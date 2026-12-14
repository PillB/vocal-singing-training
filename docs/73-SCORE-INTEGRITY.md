# 73 — Score integrity: the numbers a learner sees

Gap 6 of the 7 Dec 2026 review: "a measured score is overwritten, untouched
sliders save as 6.0/10, the arrow moves on a 0.05 change". This round makes
every number on the score card, in History and in the coach's tips come from
something that was measured or something the learner answered, and say which.

Source baseline: written red on main `1421c88` (commit `243b424`), fixed on
`claude/project-thread-xeaew4`, then merged with main `eb55f1a` (no rebase).
That main already carried PR #67's rating sources (`data-rated-by`), so this
round now builds on them rather than on a second system of its own. Evidence
dates: 2026-12-07 (first round), 2026-12-14 (merge). Method: Node `node:test`
over the shipped modules in a `vm`, Playwright Chromium with the synthetic
voices of `qa/voices/`, and `node qa/mutate.mjs coaching scoring lessonsui-kit-tail`.

## What was wrong

| # | Screen / exercise | Actual | Expected | Root cause | On main `eb55f1a` |
|---|---|---|---|---|---|
| 1 | s9 score card | Mode measured accuracy 5; the save wrote the pitch game's 4 over it | The mode's 5 is saved | `fillPitchGameScores` ran at every save and skipped nothing | Fixed for s9 by #67 (`modeMeasuresPitch`); this round refuses any estimate over any slider a mode measured (`setMicRating`) |
| 2 | s3 score card | Every take saved accuracy 2 / 5, sung or silent | Accuracy left to the learner | s3's song mode turns the game off (`game: false`), and 0 ms heard read as 0 % in tune | The 2 fixed by #67 (`MIN_VOICED_MS`, 1 s); the tap's 5 or the untouched 3 is saved in its place, fixed here (#3, #4) |
| 3 | Any exercise, "Fácil" | One tap wrote 5 into every slider nobody else rated (47 of 52 exercises are rated only by the learner) | The tap is one answer, scored once | `rateFeel` copied `FEEL[feel]` into each range input (as `ratedBy: "tap"` on main) | Still wrong; fixed here |
| 4 | Details form, "Guardar con estos detalles" | An untouched form saved each slider's starting 3: v5 read 6.0 / 10 | "Sin calificar", score "—" | A range input has no empty value; the starting 3 was read as an answer | Still wrong; fixed here |
| 5 | Score card, "vs. last time" | 6.9 → 7.0 drew ↑ | "Más o menos igual" | Any non-zero difference drew an arrow | Still wrong; fixed here |
| 6 | Coach focus, "your weakest skill" | `fillerCount: 1` (one filler: good news) was the weakest skill at 1 / 5, from two takes on one day | Only 1–5 skill ratings, 3 takes on 2 days | Every number between 1 and 5 in `metrics` counted | Fixed by #67 (`weakestSelf` / `weakestMic`); kept as is |
| 7 | s1 longest hold | The engine's 12 s of fry, tone and bridged gaps saved and logged; the mode measured 2.9 s of clear /A/ | The mode's number | The engine's `onHoldLogged` wrote `maxHold` and the hold log for every exercise | Still wrong; fixed here |
| 8 | Upgrade moment, coach focus | "Nuevo récord" for an 8 s hold; "Foco: sostenidos suaves ≥5s" | No reward for seconds held | Seconds held were treated as progress | Still wrong; fixed here |
| 9 | s11 swell | One peak 4 cents off rated pitch stability 5 / 5 | Not rated from fewer than 3 peaks | The median of one peak is that peak | Still wrong; fixed here |

Run against `eb55f1a` (the new tests copied onto it), 8 of the 9 Node tests
and 10 of the first 12 browser tests fail; the ones that pass are controls that
must pass on both (an automatic credit leaves its day unsaved; 6.0 → 7.0
draws ↑ and 8.0 → 7.0 draws ↓). There, s9 saves the measured accuracy (#67)
and fails only on its counts carrying no source; s3 saves the tap's 5 or the
form's untouched 3 as accuracy; a stand-in mode's measure on s3 is replaced
by the game's 5; s1 saves 16.2 s of hold where the mode measured 2.9 s.

Suspected shared paths, all checked: every exercise with a scale slider
(52 exercises, 108 sliders, 6 of them measured by their mode: v2
`consistency`, s16 `intonation`, s9 `accuracy` and `precision`, s11
`pitchStable`, s13 `intervalAccuracy`); every mode that patches metrics on
Stop (`applyMetricPatches`); the two pitch-game exercises (s3, s9); the only
`maxHold` field (s1); the two lower-is-better counts (v7 and v11
`fillerCount`); History's day rebuild (`sync.js daysOf`), which read a take
with no score as an automatic credit.

## Routes compared before editing

**Ratings with a source (chosen).** Each field keeps who gave its value, in
#67's `data-rated-by`: the learner (`self`, from trusted key or pointer
events only, so the app's own writes never count as theirs), or the
microphone (`mode`, `game`, `picture`). The score card groups these as
measured, the learner, or one tap. The tap is stored as itself (`feel`) and
scored as one row; it writes no slider, so `tap` survives only on takes
saved before this round. A slider nobody rated saves "" and reads "—", with
no thumb on its track. *What an expert would reject:* a click that leaves a
slider at 3 is still an answer, so "moved" cannot be the test; a trusted
click on an unrated slider marks it the learner's even when the value stays
(`bindRatingField`), while a click that leaves a rated value as it was
leaves its rater. Every key that sets a 1–5 slider moves it off its starting
3 (all 108 sliders are 1–5, step 1), so the input event covers the keyboard.
Old takes cannot be told apart and are not reinterpreted.

**Keep the tap in the sliders, as #67 shipped it (rejected).** #67 already
labels those values `tap` and keeps them out of the weakest-skill ranking,
so the coach is safe. The score is not: one "Fácil" on v5 is still 10.0 / 10
from three copies of one answer, and the breakdown shows three skills rated
5 that nobody rated. One answer should count once.

**Keep the sliders, score untouched as 3 (rejected).** A survey
methodologist rejects a default as an answer: on sliders the starting
position draws answers to itself, and with no default the missing answers
become visible instead of disguised (Liu & Conrad, *Social Science Computer
Review*, doi:10.1177/0894439319879132). 6.0 / 10 for a form nobody touched
is that bias in the score.

**Count a script's input event as the learner's (rejected).** The first
round marked anything that was not the app's own write as the learner's.
#67 keys on `event.isTrusted`, which a screen reader's or the keyboard's
change passes and a script's dispatch does not. That is the stronger test,
so it stays; the specs now set sliders with real keys, not `fill()`.

**Rescore old takes (rejected).** AGENTS.md forbids auto-correcting
historical scores without provenance. Old takes keep their score.

**Arrow threshold from a measured MDC (deferred, not available).** The right
floor is MDC95 = 1.96 · √2 · SEM from test-retest data of this score, which
does not exist yet. Until then a change of 1.0 or more: one step of one of two
sliders, and still under the 2 points held as a meaningful change on an
11-point rating scale (Farrar et al. 2001, PMID 11690728). Compared in tenths,
as shown: 8.2 − 7.2 is 0.999… in floating point.

**A second weakest-skill rule (dropped at the merge).** The first round had
its own `weakestOf` (3 ratings on 2 days, after Speyer et al. 2010, PMID
19111437: one day's trials are less reliable than two or three days'). #67
landed the same rule first, with ties giving no tip and the learner's
ratings and the microphone's ranked apart, so this round uses #67's.

## What changed (against `eb55f1a`)

- `js/metrics.js`: an unrated scale is skipped (0 of 0, "Sin calificar · no
  cuenta"), the tap is one row ("Cómo te fue", 5 / 3 / 2 of 5), each row
  names its source, `change(prev, next)` with `MIN_REAL_CHANGE = 1`, a score
  with nothing rated is "—" (`max: 0`), not 0 / 10. #67's effort answer
  (`selfReport`) stays uncounted.
- `js/app.js`, `css/styles.css`: a slider nobody rated reads "—", says "Sin
  calificar" to a screen reader and is drawn by the page as a bare track;
  the thumb appears once it is rated (`:not([data-rated-by])`).
  `setMicRating` writes over neither the learner's rating nor a mode's
  measure; `rateFeel` writes no slider; `collectMetrics` saves "" for an
  unrated slider; a count a mode wrote is `mode`, one the learner typed is
  `self`; s1's hold comes from its mode alone (form and hold log); the score
  card says "Más o menos igual que la última vez (6.9 y ahora 7.0)"; "Guardado
  sin calificar" when nothing was rated.
- `js/storage.js`: a take keeps `feel` (only the three answers, checked with
  a list, never `in`) and `rated: true`; a take re-rated to "not scored"
  stops being the last score.
- `js/value-pulse.js`: no `hold_pr` moment; no "holds ≥5 s" focus.
- `js/practice-modes.js`: `swellPitchStable` needs 3 peaks.
- `js/sync.js`: a rated take with no score still marks its day saved.

## Trade-offs

- **A tap now weighs one row.** s4 "Normal" with the clock met was 7.0, is
  now 8.0; "Me costó" 5.5 → 7.0. The tap no longer drags every slider with
  it, so a take's score moves less with the tap. Intended; it changes how
  scores compare with those saved before.
- **Old takes are not reinterpreted.** They keep their scores, and their
  `tap` labels keep them out of the weakest-skill ranking as #67 ruled.
- **The arrow can compare takes rated differently** (a tap last time, three
  sliders now). Same as main; recorded, not solved here.
- **A 1.0 floor is a convention, not a measurement.** It may hide a real
  0.5 change and still shows noise above 1.0. Replace it with MDC95 once
  test-retest data exist.
- **The pitch game's floor is #67's 1 s of voice heard** (the first round
  used 2 s of scored singing). One second is enough for one sung note;
  shorter takes are refused anyway (`canSaveRatedTake`, 15 s).
- **The mode overwrites a slider at Stop**, even one the learner set during
  the take; a measurement of this take beats a guess made while singing it.
  Counts keep the larger of the mode's and the learner's number, as before.
- **Only trusted events are the learner's.** A browser extension that fills
  forms by script would not rate. Screen readers and switch access change
  the value through the browser, which marks the event trusted.
- **s1's hold log** now has one entry per take (the mode's best clear /A/)
  instead of every voiced stretch over 2 s.
- Not changed: the fallback achievements `hold_5` / `hold_10`, and s1's copy
  "aiming for +1–2 seconds". Both reward seconds held; flagged for the
  curriculum owner, outside this brief.

## Tests and negative controls

`tests/node/score-integrity.test.mjs` (7 tests),
`tests/node/score-integrity-sync.test.mjs` (2) and
`tests/score-integrity.spec.js` (13 browser tests). Each models the wrong
behaviour and a nearby valid case that must still pass: the measured value
and a game reading that differs; a stand-in game's reading, which fills a
slider left alone, the mode's measure and the learner's answer it must not
replace; an untouched slider and one set from the keyboard at its own 3; a second
take's slider back at its 3, unrated, and the first take's 2 shown; a
trusted click at 3 on an unrated slider (an answer) and on a measured one
(still measured); 6.9 → 7.0 "same" and 6.0 → 7.0 "↑", 8.0 → 7.0 "↓",
7.2 → 8.2 "↑" across the float trap; a 9.4 s hold and the `sessions_3`
moment that must still come; 1, 2 and 3 swell peaks; a stored `feel` of
`"toString"` and junk `ratedBy` kinds.

The weakest-skill tests went with the first round's `weakestOf`; #67's
`tests/node/class-kit*.test.mjs` and mutants LK21–27 and WK1–5 guard the
same rule.

`tests/finish-rating.spec.js` (#67's "where a 1–5 rating came from") now
expects a tap to leave the sliders unrated: s11's `dynamicControl` is "",
s3's accuracy is the game's, the picture's or the learner's, never the
tap's. #67's mutants LK29, LK33, WK7 and WK8 were re-anchored: LK33 and WK8
now put back a tap loop (as `tap`, as `self`), WK7 drops the learner's guard
from the new `setMicRating` line.

Mutants: `qa/mutants/score-integrity.mjs`, 13 Node rows (SCN1–6, SCN11–17)
in the `coaching` set and 10 browser rows (SCB1, SCB4–12) in the `scoring`
set. SCN7–10 and SCB2–3 were retired, not reused, when #67's mutants turned
out to guard the same defects. Each row puts one defect back (or loses one
part of a fix). Results are under "Runs".

No shipped exercise runs the pitch game into a slider its mode does not
measure: s3's song mode turns the game off and s9's mode measures its own.
The "an estimate fills only what nobody rated" rule is therefore tested with
a stand-in game that heard 5 s of singing, 90 % in tune, and stated as such.

## Runs

Local, Chromium from Playwright's pinned build (1.61.1), 2026-12-14.

- On the main merge (`4f15506`): `npm run lint` green (three stale
  complexity exceptions pruned: the old `paintScore`, swell `onStop`,
  `suggestUpgradeMoment`); `npm run test:core` 2,545 tests, 2,541 pass,
  0 fail, 4 existing payment TODOs; every browser spec that reads the form,
  the score card, holds or the coach (52 specs, 1,017 tests) 1,016 pass,
  and the one failure, #67's class-lessons test expecting a tap to write the
  slider, was changed and passes; `score-integrity` and `finish-rating`
  45 of 45. Mutants: `coaching` 18 of 18 killed (0.18 s each), `lessons`
  (#67's LK21–27 and WK1–5 among them) 229 of 229.
- On the merge with mic honesty (`551ab41`, PR #108): lint green;
  `test:core` 2,589 tests, 2,585 pass, 0 fail, 4 TODOs (its swell fixture
  had two peaks and now has three); the seven specs both PRs touch
  (`score-integrity`, `finish-rating`, `class-lessons`, `noise-bleed`,
  `audio-regression`, `exercise-viz-dynamics`, `exercise-viz-resonance`)
  113 of 113; `scoring` 13 of 13 killed (10.9 s each).
- On the merge with #108's head `b1bbf67` (groups 3 and 4 plus mic
  honesty), `e9ea0c7`: lint green; `test:core` 3,475 tests, 3,425 pass,
  0 fail, 50 TODOs; mutants `coaching` 18 of 18, `noise` 33 of 33,
  `scoring` 13 of 13, `noiseui` 10 of 10. Browser rerun of 58 specs
  (1,082 tests): 1,040 pass, 42 fail. One is a load flake that passes
  alone (`focus-not-obscured`); every other failure sampled also fails on
  `b1bbf67` alone and passes on #82's `fdb367a`, so it comes with mic
  honesty: a Start that never goes live under the test clock
  (`practice-hidden-time`, `learner-flows` FLOW-10, four `marketing-claims`
  journeys, `production-contracts`, `voice-path`, `ab-events`). Reported
  to that branch; listed in the project file
  `plans/score-integrity-e9ea0c7-browser-failures.md`.
- On the merge with #108's fixed head `7b2e9da` (Start goes live at once
  again; the pitch picture no longer scores the piano's turn, Codex's
  finding on this PR): lint green; `test:core` 3,482 tests, 3,432 pass,
  0 fail, 50 TODOs; mutants `coaching` 18 of 18, `noise` 34 of 34,
  `scoring` 13 of 13, `noiseui` 20 of 20, `lessonsui-kit-tail` 41 of 41 (LK31 among them);
  the ten specs that held the 42 failures plus `score-integrity`,
  `finish-rating` and `class-lessons`, 179 of 179.
- `lessonsui` 32 of 32 and `lessonsui-kit-tail` 40 of 41 killed, run on
  `4f15506` because their baselines include `practice-hidden-time`. #67's
  LK31 survived: this round's guard in `setMicRating` (no estimate over a
  mode's measure) covers its case, so its test could no longer tell. The
  s9 test now has a second take the mode measured nothing in, where the
  game's 1.5 s in tune must still leave accuracy and precision unrated;
  LK31 turns it red (checked by hand on the head: `accuracy: "5"` and
  `precision: "2"` saved as the game's).
- Found by the runs and fixed: the copy gate caught "Saved, not rated" (an
  "X, not Y" tail); SCB1's test title had changed, so its baseline was red;
  SCB12 survived (nothing repainted an unrated slider), so a test of a
  second take after a save now checks it reads "—" again.
- Against `eb55f1a` with the new tests copied on: 8 of 9 Node and 10 of 12
  browser tests fail (see "What was wrong").

## Red-team passes

1. **Malformed and adversarial input.** Stored `ratedBy` with unknown kinds
   (#67's `ratedByOf` drops them); `feel` of `"__proto__"` or `"toString"`
   (a list check and `hasOwnProperty`, never `in`); `change("x", 7)`,
   `null`, `""`. Each is a test.
2. **State and interruptions.** A details save after a tap keeps the tap; a
   re-rate keeps the take's id and day and does not add a session; a take
   re-rated to "not scored" gives back the last score; a short take still
   saves nothing (`canSaveRatedTake`); a second take in the same open starts
   unrated again (#67's `clearTakeRatings`, now also for counts).
3. **Accessibility.** An unrated slider has `aria-valuetext="Sin calificar"`
   and shows "—"; the keyboard sets it like a pointer (ArrowRight/ArrowLeft
   back to 3 is an answer, tested); the "—" text says not rated, not colour
   alone. Only trusted events rate, and assistive technology's are trusted.
4. **Numerical and scientific.** The float trap (8.2 − 7.2); a count read as
   a rating; one peak read as stability; a 0 ms game read as 0 % in tune;
   the engine's voiced time read as a held tone; one tap counted three
   times. The 1.0 floor is stated as a convention with its source, not as a
   measured MDC.
5. **Integration, privacy, CI.** `ratedBy` and `feel` are fixed words, stored
   with the take and synced like its metrics; nothing new leaves the device.
   The merge was checked against #67's own tests and mutants, not only this
   round's. Mutants ride sets CI already runs (`coaching`, `scoring`,
   `lessonsui-kit-tail`), so no new job.

## Aesthetic and legibility passes

Chromium screenshots of v5 (details form, unrated card) and v4 (6.9 → 7.0
with a tap), Spanish and English, at each size; the card's scroll width was
read against its client width each time.

1. **Desktop (1280).** Score card: "—" in place of "6.0 / 10", each row
   "Sin calificar · no cuenta". Found: the native slider kept its thumb in
   the middle beside the "—", a 3 nobody gave in picture if not in words.
   Fixed: the details form's sliders are drawn by the page, an unrated one
   is a bare track; the thumb appears on the first answer. Tested by the
   accent pixels in the slider (none unrated, more than 40 answered; SCB11).
2. **Narrow mobile (360).** "Más o menos igual que la última vez (6.9 y
   ahora 7.0)" wraps inside the card; no horizontal overflow (card 302 of
   302 px, page 360 of 360).
3. **High zoom and keyboard (640 × 450 at 2×, the 200 % view of a
   1280-wide window).** No overflow (559 of 559 px); the global
   `:focus-visible` outline rings the slider; arrows, Home and End set it.
   Forced colours fall back to the system slider (its thumb shows; the "—"
   and "Sin calificar" still say not rated).
4. **Colour, animation, locale.** Track in `--text-muted` (10:1 on the
   card), thumb in the accent with a card-coloured ring; no new animation;
   every new string exists in Spanish and English (`metrics.notRatedCounted`,
   `metrics.sum.unrated`, `metrics.src.*`, `rate.feelLabel`,
   `rate.savedUnrated`, `retain.compareSame`), and the English "About the
   same" is tested. "Saved, not rated" was reworded to "Saved without a
   rating" for the copy gate (no "X, not Y" tail).

These are Chromium checks, not a fresh human, Safari or device sign-off.

## Remaining gates

- Hosted CI on the merged head (pushed with `[skip ci]` for the merge train).
- A measured MDC for this score, from test-retest takes, to replace the 1.0
  floor.
- Whether `hold_5` / `hold_10` and s1's "+1–2 seconds" copy should go too.
