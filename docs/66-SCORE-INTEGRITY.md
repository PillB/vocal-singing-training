# 66 — Score integrity: the numbers a learner sees

Gap 6 of the 7 Dec 2026 review: "a measured score is overwritten, untouched
sliders save as 6.0/10, the arrow moves on a 0.05 change". This round makes
every number on the score card, in History and in the coach's tips come from
something that was measured or something the learner answered, and say which.

Source baseline: main `1421c88` (tests written red there first, commit
`243b424`). Evidence date: 2026-12-07. Method: Node `node:test` over the
shipped modules in a `vm`, Playwright Chromium with the synthetic voices of
`qa/voices/`, and `node qa/mutate.mjs coaching scoring`.

## What was wrong (seen on main)

| # | Screen / exercise | Actual on main | Expected | Root cause |
|---|---|---|---|---|
| 1 | s9 score card | Mode measured accuracy 5; the save wrote the pitch game's 4 over it (2 when the game heard nothing) | The mode's 5 is saved | `fillPitchGameScores` ran at every save and skipped nothing |
| 2 | s3 score card | Every take saved accuracy 2 / 5, sung or silent | Accuracy left to the learner | s3's song mode turns the game off (`game: false`), and 0 ms heard read as 0 % in tune |
| 3 | Any exercise, "Fácil" | One tap wrote 5 into every slider the learner never moved (47 of 52 exercises are rated only by the learner) | The tap is one answer, scored once | `rateFeel` copied `FEEL[feel]` into each range input |
| 4 | Details form, "Guardar con estos detalles" | An untouched form saved each slider's starting 3: v5 read 6.0 / 10 | "Sin calificar", score "—" | A range input has no empty value; the starting 3 was read as an answer |
| 5 | Score card, "vs. last time" | 6.9 → 7.0 drew ↑ | "Más o menos igual" | Any non-zero difference drew an arrow |
| 6 | Coach focus, "your weakest skill" | `fillerCount: 1` (one filler: good news) was the weakest skill at 1 / 5; two takes on one day were enough | Only 1–5 skill ratings, 3 takes on 2 days | Every number between 1 and 5 in `metrics` counted, from any take |
| 7 | s1 longest hold | The engine's 12 s of fry, tone and bridged gaps saved and logged; the mode measured 2.9 s of clear /A/ | The mode's number | The engine's `onHoldLogged` wrote `maxHold` and the hold log for every exercise |
| 8 | Upgrade moment, coach focus | "Nuevo récord" for an 8 s hold; "Foco: sostenidos suaves ≥5s" | No reward for seconds held | Seconds held were treated as progress |
| 9 | s11 swell | One peak 4 cents off rated pitch stability 5 / 5 | Not rated from fewer than 3 peaks | The median of one peak is that peak |

Suspected shared paths, all checked: every exercise with a scale slider
(52 exercises, 108 sliders, 6 of them measured by their mode: v2
`consistency`, s16 `intonation`, s9 `accuracy` and `precision`, s11
`pitchStable`, s13 `intervalAccuracy`); every mode that patches metrics on
Stop (`applyMetricPatches`); the two pitch-game exercises (s3, s9); the only
`maxHold` field (s1); the two lower-is-better counts (v7 and v11
`fillerCount`); History's day rebuild (`sync.js daysOf`), which read a take
with no score as an automatic credit.

## Routes compared before editing

**Ratings with a source (chosen).** Each field carries where its value came
from: written by the mode, the game, the engine or the clock (stored as
`measured`), or set by the learner (`self`); the tap is stored as itself
(`feel`, source `tap`). A slider starts `data-unset` and reads "—" until it
is answered, with no thumb on its track. *What an expert would reject:* a
click that leaves a slider at 3 is still an answer, so "moved" cannot be the
test; a click on an unrated slider marks it the learner's even when the value
stays (`bindRatingField`), while a click that leaves a measured value as it
was leaves it measured. Every key that sets a 1–5 slider moves it off its
starting 3 (all 108 sliders are 1–5, step 1), so the input event covers the
keyboard; a keydown handler written for it first was dead code, found by a
surviving mutant and removed. Old takes have no sources and cannot be told
apart, so they are not reinterpreted.

**Keep the sliders, drop the tap from them, score untouched as 3 (rejected).**
A survey methodologist rejects a default as an answer: on sliders the
starting position draws answers to itself, and with no default the missing
answers become visible instead of disguised (Liu & Conrad, *Social Science
Computer Review*, doi:10.1177/0894439319879132). 6.0 / 10 for a form nobody
touched is that bias in the score.

**Rescore old takes (rejected).** AGENTS.md forbids auto-correcting
historical scores without provenance. Old takes keep their score; only the
weakest-skill tip stops reading their values as ratings.

**Arrow threshold from a measured MDC (deferred, not available).** The right
floor is MDC95 = 1.96 · √2 · SEM from test-retest data of this score, which
does not exist yet. Until then a change of 1.0 or more: one step of one of two
sliders, and still under the 2 points held as a meaningful change on an
11-point rating scale (Farrar et al. 2001, PMID 11690728). Compared in tenths,
as shown: 8.2 − 7.2 is 0.999… in floating point.

**Weakest skill from any take (rejected).** One day is that day's voice,
room and sleep. For maximum phonation time, the mean of five trials on one
day had a reliability of 0.84, over two days 0.91 and three days 0.94
(Speyer et al. 2010, PMID 19111437). A skill is named weakest only from 3
ratings on 2 days, and only a catalogue scale metric with a `measured` or
`self` source counts.

## What changed

- `js/metrics.js`: an unrated scale is skipped (0 of 0, "Sin calificar · no
  cuenta"), the tap is one row ("Cómo te fue", 5 / 3 / 2 of 5), each row
  names its source, `change(prev, next)` with `MIN_REAL_CHANGE = 1`, a score
  with nothing rated is "—" (`max: 0`), not 0 / 10.
- `js/app.js`, `css/styles.css`: sliders start unset, drawn by the page
  with a bare track and no thumb until answered; `writeRating` marks
  measured writes;
  `gameRating` never overwrites a mode's or the learner's value and the game
  writes nothing from under 2 s of scored singing; `rateFeel` writes no
  slider; s1's hold comes from its mode alone (form and hold log); the score
  card says "Más o menos igual que la última vez (6.9 y ahora 7.0)".
- `js/storage.js`: a take keeps `feel`, `sources` (only the three kinds, no
  `__proto__`), and `rated: true` when rated with nothing scored; a take
  re-rated to "not scored" stops being the last score.
- `js/value-pulse.js`: `weakestOf` (scale, sourced, 3 takes on 2 days); no
  `hold_pr` moment; no "holds ≥5 s" focus.
- `js/practice-modes.js`: `swellPitchStable` needs 3 peaks.
- `js/sync.js`: a rated take with no score still marks its day saved.

## Trade-offs

- **A tap now weighs one row.** s4 "Normal" with the clock met was 7.0, is
  now 8.0; "Me costó" 5.5 → 7.0. The tap no longer drags every slider with
  it, so a take's score moves less with the tap. Intended; it changes how
  scores compare with those saved before.
- **Old takes are not reinterpreted.** They keep their scores; their values
  stop feeding the weakest-skill tip, so a returning learner may see no tip
  until 3 new rated takes on 2 days exist.
- **The arrow can compare takes rated differently** (a tap last time, three
  sliders now). Same as main; recorded, not solved here.
- **A 1.0 floor is a convention, not a measurement.** It may hide a real
  0.5 change and still shows noise above 1.0. Replace it with MDC95 once
  test-retest data exist.
- **Unknown metric ids** (a retired skill) are never named weakest.
- **The mode overwrites a slider at Stop**, even one the learner set during
  the take; a measurement of this take beats a guess made while singing it.
  Counts keep the larger of the mode's and the learner's number, as before.
- **2 s floor for the pitch game** is a heuristic: one held note's worth.
- **s1's hold log** now has one entry per take (the mode's best clear /A/)
  instead of every voiced stretch over 2 s.
- Not changed: the fallback achievements `hold_5` / `hold_10`, and s1's copy
  "aiming for +1–2 seconds". Both reward seconds held; flagged for the
  curriculum owner, outside this brief.

## Tests and negative controls

`tests/node/score-integrity.test.mjs` (10 tests),
`tests/node/score-integrity-sync.test.mjs` (2) and
`tests/score-integrity.spec.js` (12 browser tests). Each models the wrong
behaviour and a nearby valid case that must still pass: the measured 5 and a
game reading that differs; an untouched slider and one set from the keyboard
at its own 3; 6.9 → 7.0 "same" and 6.0 → 7.0 "↑", 8.0 → 7.0 "↓", 7.2 → 8.2
"↑" across the float trap; `fillerCount` and the `personaReady` rating that
must still be found; 3 takes on 1 day and 3 on 2 days; an old take, a tap's
copy and a measured value; a 9.4 s hold and the `sessions_3` moment that must
still come; 1, 2 and 3 swell peaks; a stored `__proto__` source and a kind
nobody writes.

Mutants: `qa/mutants/score-integrity.mjs`, 17 Node rows (SCN1–17) in the
`coaching` set and 11 browser rows (SCB1–11) in the `scoring` set. Each puts
one defect back (or loses one part of a fix). All are KILLED (local runs of
2026-12-07: `coaching` 22 of 22 at 0.17 s each, `scoring` 13 of 13 at
11.6 s each, SCB11 judged on its own). The first ids, SI and SB, were taken
by other sets (`tests/node/mutant-ids.test.mjs` caught it).

No shipped exercise runs the pitch game into a slider its mode does not
measure: s3's song mode turns the game off and s9's mode measures its own.
The "learner's answer wins over the game" rule is therefore tested with a
stand-in game that heard 5 s of singing, 90 % in tune, and stated as such.

Older specs that encoded the defects were changed, not deleted:
`finish-rating.spec.js` (a guided step's "Normal" is 8.0, untouched sliders
save ""), `redteam-history-plan.spec.js` (a retired id with sources),
`rt2-p2-lapsed.spec.js` (`sessions_3` in place of `hold_pr`).

## Red-team passes

1. **Malformed and adversarial input.** Stored `sources` with an own
   `__proto__` key, an unknown kind, a non-object; `feel` of `"__proto__"` or
   `"toString"` (`hasOwnProperty`, never `in`); `change("x", 7)`, `null`,
   `""`. Each is a test.
2. **State and interruptions.** A details save after a tap keeps the tap; a
   re-rate keeps the take's id and day and does not add a session; a take
   re-rated to "not scored" gives back the last score; a short take still
   saves nothing (`canSaveRatedTake`), and a refused tap writes no slider.
3. **Accessibility.** An unset slider has `aria-valuetext="Sin calificar"`
   and shows "—"; the keyboard sets it like a pointer (ArrowRight/ArrowLeft
   back to 3 is an answer, tested); unset sliders take the muted accent
   colour, not colour alone: the "—" text says it.
4. **Numerical and scientific.** The float trap (8.2 − 7.2); a count read as
   a rating; one day's takes read as a skill; one peak read as stability; a
   0 ms game read as 0 % in tune; the engine's voiced time read as a held
   tone. The 1.0 floor and the 3-takes / 2-days rule are stated as
   conventions with their sources, not as measured MDCs.
5. **Integration, privacy, CI.** Sources are three fixed words, stored with
   the take and synced like its metrics; nothing new leaves the device. Old
   takes and other threads' fixtures still load. Mutants ride sets CI
   already runs (contracts' `coaching`, the `scoring` job), so no new job
   and no unmeasured time rate.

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
   same" is tested.

These are Chromium checks, not a fresh human, Safari or device sign-off.

## Remaining gates

- Hosted CI on the rebased head (after #66, #67 and #76), and the bundles
  rebuilt for #76.
- A measured MDC for this score, from test-retest takes, to replace the 1.0
  floor.
- Whether `hold_5` / `hold_10` and s1's "+1–2 seconds" copy should go too.
