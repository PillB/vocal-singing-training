# Chequeo de afinación: the unaided pitch check

Evidence date: 2026-12-07. Branch `claude/project-thread-ujyu0f`, from main
`1421c88`. Brief: thread 7 of the 2026-12-07 plan ("Build the unaided pitch
check"), critic gap 9: *the app cannot show that anyone learns*.

This page is the design record: what the check measures and how, what it
cannot claim, every trade-off, the tests and mutants that hold it, and the
pilot that alone can show whether it measures learning.

## 1. Why a separate check

Every pitch number the app showed before came from practice *with* help: a
lane, a dot, cents, "sube/baja", a lock that waits. Those numbers measure how
well someone follows feedback, not whether they sing more in tune without it.
And the practice gates censored the very learners who most need measuring:
s9 locked a note only inside ±35 c and the scales inside ±40 c, so a learner
45–100 c off locked nothing and the take stored nothing.

So the check is a short test with **no feedback of any kind while it runs**,
modelled on the Seattle Singing Accuracy Protocol (SSAP; Pfordresher &
Demorest 2020, the construction and validation chapter; Demorest et al. 2015,
Music Perception 32(3)). It is the only number the app may use to say that a
learner sings more (or less) in tune than before: the Historial card, the
arrow on the score card of a pitch exercise, the Pro tip, and any later
guarantee all read `VTPitchCheck.outcome()` and nothing else.

## 2. Protocol (`chequeo-ssap-1`)

| Part | This check | SSAP | Why it differs |
|---|---|---|---|
| Key | Degree 3 on the learner's comfortable "uu" (a warm-up), clamped to MIDI 36–72; the first check's key is reused while the comfort pitch stays within 3 semitones | One of five keys per sex whose mediant is near the median f0 of the comfort pitch | A key per learner instead of five fixed ones: no sex question, no key 2 semitones away from comfort. Reusing the first key keeps checks comparable. |
| Single pitches | 5 with a voice model, 5 with the piano, degrees 1–5, each once | 10 per subtest (5 pitches × 2) | The brief's 3 minutes. Half the trials raises the standard error; the synthetic retest below was run on this shortened form. |
| Patterns | 1 practice + the SSAP's 6 four-note patterns within a fifth (Appendix A) | Same | — |
| Voice model | Synthesized /u/ (glottal source −12 dB/octave through Peterson & Barney 1952 formants, 5 Hz ±8 c vibrato), male or female by the comfort pitch | Recorded human voices | No recordings in the app. A synthetic model is a known gap (section 8). |
| Feedback | None while it runs; the result after the last trial | Result after the end | Same rule. |
| Timing | 1.2 s stimulus, 450 ms gap, answer window 4 s (single) / 6.5 s (pattern), ends early after a sung answer and a pause | Fixed windows | Shorter on average, same ceiling. |

During the run the screen shows only: which part and trial of how many,
"Escucha"/"Canta", a bar for the time left and a dot that says whether the
microphone hears anything. Never a pitch, note name, cents, a direction, a lane
or a score (tests/pitch-check.spec.js reads every visible text in the dialog on
every animation frame of a run).

## 3. Measurement (js/pitch-check.js)

- **Target-blind.** `measureNote(samples)` takes the voiced samples only; it
  never sees the target. The target enters once, in `scoreNote`, as the
  subtraction that turns the sung pitch into an error. A singer 100 c off is
  stored 100 c off. (Node test: the same samples give the same sung pitch
  against targets 50, 51 and 44; mutant PK1 adds a ±40 c gate and turns it
  red, PK2 pulls readings toward the target and turns it red.)
- **Central half.** The pitch of a note comes from the central half of its
  voiced samples in time order, as the SSAP does. Readings over 1.5 semitones
  from the central half's middle reading are strays and set aside; a semitone
  cut the peaks of a ±100 c vibrato on one side and left single notes 17–19 c
  off. The middle reading is one that was sung (the lower of the two middle
  ones): red-team, a note held half on one pitch and half on another 4
  semitones away had its two middle readings a pitch apart, their average
  sat over 1.5 semitones from both, no reading was kept, and the note was
  stored **6000 c** off (the target's whole value). Now it is stored at one of
  the two pitches sung (Node test, mutant PK31).
- **Mean, not median; tapered on a single note.** The SSAP takes the median.
  On synthetic voices with ±25 c vibrato the median of 1–2 cycles cut
  mid-cycle sat up to 4.5 c off; the mean of the central half, 1.7 c (mutant
  PK4). A vibrato is heard near its mean f0 (Shonle & Horan 1980). A plain
  mean over T seconds of a vibrato of rate f and depth A is still off by up to
  A·|sin(πfT)|/(πfT), whatever the detector: up to 9 c for a ±100 c vibrato
  over the 3.5 cycles of a single note's central half (measured on main's
  detector: 3.1–7.2 c at every one of 8 phases). A single note's central half
  is therefore averaged under a Hann taper, each reading weighted by its own
  time: the leak falls to about A/(πfT(f²T²−1)), and the same 8 phases read
  within 1.3 c (mutant PK30; the test's bound is 2.5 c at any phase). Under
  two vibrato cycles (450 ms, two cycles of a 4.5 Hz vibrato) the taper leaks
  more than the plain mean. Found when main's new detector (December, "read
  the newest periods") moved the phase at which the old 6 c bound was read and
  turned it red: the bound had passed by phase, not by design.
- **A pattern note's centre** (`shortCentre`, since 2026-12-15). A pattern
  note's central half is about 260 ms, 1.4 cycles of a 5.5 Hz vibrato; its
  plain mean is off by up to 2.2 c for a ±10 c vibrato and 22 c for a ±100 c
  one, and a busy device's uneven frames bunch its readings at one phase and
  add more. So the vibrato is fitted out: the least-squares centre of
  c + a·sin(2πft) + b·cos(2πft) through the readings at the times they were
  read (each frame's end), for the rate f in 3.5–9 Hz that fits best, around
  the usual 4.5–7 Hz (Prame 1994; Sundberg 1987). A best rate at either end
  of that range is a slower wobble, a drift or a faster tremor, which 260 ms
  cannot tell from the centre; those, and a central half under 6 readings (a
  fit needs more than its four unknowns), keep the plain mean, exactly.
  Found in CI (run 49461408840, 2026-12-15): a note sung 60 c off was stored
  at 63.3 c, frames 26 ms on average, the note's full 522 ms voiced and a
  5 c spread (no leak from the next note). With frames of 17 or 35 ms at
  random, the browser singer's ±10 c pattern had a note over 3 c in 12 % of
  draws (up to 5 c); none now, the worst 1.7 c (mutants PK32–PK35).
- **A central half read too seldom is `sparse`** (since 2026-12-24). The fit
  needs 6 readings in a pattern note's 260 ms central half, about 23 a
  second; the `few` floor is 11. Between the two, on a slow device or a busy
  one that slowed through one note, the centre is the plain mean, and
  `measureNote` says so (`centre`: `taper`, `fit`, `mean` when no vibrato
  rate fits, or `sparse`); the note keeps `sparse` and the record keeps it
  (flag 8), so the pilot can tell a struggling device's notes from fitted
  ones. Records stored before 2026-12-24 have no flag 8: their notes read back
  `sparse: false` either way, so a pilot must count only checks from that day
  on. Found in CI (PR #154, run 51495181037): the 3 c test stored 103.3 c
  for 100 sung. Reproduced under load: the note read 9 times in 494 ms
  (frames 37–101 ms, 18 a second, so the run's share under 11 a second stayed
  under 5 %), a central half of 5, and the plain mean 2.7 c off; the same
  readings fitted at the singer's 5.5 Hz, 0.0 c. On simulated pattern notes
  (500 a case, readings every 35–100 ms, a ±10 c vibrato at 4.5–6.5 Hz) the
  plain mean is up to 6.8 c off (p99 4.6 c); at ±50 c, 27 c (p99 22 c).
  **Nothing better is safe there.** Seven estimators were swept on the same
  notes, with and without a linear drift and a 150–200 ms scoop. Those that
  stay inside the central half (each reading weighted by its frame's time,
  or the trapezoid area) did not help (p99 20–25 c at ±50 c). Those that
  borrow from the rest of the note fixed the vibrato (p99 2–7 c at ±50 c):
  its rate taken from the whole note and fitted in the middle, the whole
  note's vibrato (with a trend) subtracted, or the window widened to 6
  readings. All of them took a scoop or a drift for a vibrato: up to 38 c
  off with a 30 c drift where the plain mean was 5.5 c, 90–330 c with a scoop
  where it was 16–44 c. So a sparse note keeps the plain mean, and the 3 c
  test holds each note to the bound of how it was measured: 3 c fitted or
  tapered, the slow-device test's 5 c sparse. Measuring a run with a sparse
  note again was tried first and dropped: on a loaded CI runner, runs at
  30 ms frames on average (2 % under 11 a second) read 3 and 4 of 4 pattern
  notes sparse, one after the other (PR #154, run 51508105094), so the test
  would have stopped unverified on such a runner. The
  slow-device test checks the flag end to end: its pattern notes are
  `sparse`, its single notes not. And because the 3 c test takes its bound
  from the app's own flag, it also counts the engine's readings itself (each
  frame's pitch as the engine relays it, on the test's clock, from each sung
  note's start to 80 ms after its end) and requires the flag to agree where
  the count can tell: 7 or more in the central half must be fitted, 4 or
  fewer sparse. A fit that asked for 20 readings would otherwise have turned
  it into a 5 c test unseen (PU24; PK44 in Node). **Known limit,** seen in the same sweep: the central half is
  taken by count, so a burst of slow frames moves it off the note's middle in
  time. With a 150 ms scoop and a burst, notes were up to 47 c off with no
  vibrato and 68–86 c with one (no burst: 10–18 c). Taking it by time would
  fix that. Reading the pitch at a fixed hop off the main thread (an
  AudioWorklet), not once a drawn frame, would end sparse notes too, on slow
  phones and loaded runners alike; neither is done yet.
- **A dropout keeps its time** (since 2026-12-15, round 7). A reading's time
  is its end on the note's clock, and a frame with no pitch inside a note
  runs that clock on without adding a reading or any voiced time: the
  vibrato kept moving through it. A pattern's samples are stamped on the
  answer's clock before the cut into notes sets the unvoiced ones aside
  (`stampTimes`), and s9's and the scales' notes keep a pitchless frame once
  the note has begun. Found by review (Codex on the group-7 tip, PR #123):
  the fit read each note's readings against time with its dropouts cut out,
  so a 527 ms note 30 c sharp with a ±100 c, 5.5 Hz vibrato and seven 17 ms
  dropouts was stored at 57.7 c (41.6 c by the plain mean before the fit);
  now 30.0 c. The voiced-time floors (250 ms, 11 readings a second) and the
  taper's two cycles count voiced time only. The taper still windows voiced
  time (section 8, 15).
- **Octaves.** Samples an octave from the note's own median are folded to it
  (the note's majority octave, not the target's). The error is then folded to
  the nearest octave of the target with the octave kept beside it, so a man
  answering a woman's voice an octave down matched it, and the raw cents stay
  in the record. The SSAP corrects octave jumps between adjacent samples with a
  300 c smoothness tolerance; both are target-blind.
- **Abstention.** Under 250 ms voiced is "no medido" (`short`), silence is
  "no medido" (`silence`), a pattern note with no segment is `missing`, and a
  note read fewer than 11 times a second is `few` (a slow device, below).
  None of them is a hit or a miss. A check with under 60 % of its notes measured has
  **no outcome** ("no hay resultado"), never a number built on a few notes.
- **The app's own sound** is never the learner's note: frames while the piano
  or voice model sounds are excluded, and the answer window opens only after
  the stimulus's tail (browser test with the speaker routed into the synthetic
  microphone at full level and a silent learner: 0 notes measured; mutant PU2).
- **Patterns** are split at pitch steps inside voiced runs, found on the
  line smoothed by a running median over 180 ms (about one cycle of a 5–7 Hz
  vibrato): a new note starts at the first reading whose smoothed pitch sits
  over 60 c from the current note's. The window is also what a step must
  last, in time, whatever the frame rate. The note's pitch is still measured
  from its raw readings. A piece too short to
  be measured (under 250 ms) inside one voiced line is a glide, joined to the
  note it leads into: a beginner's scoop belongs to its note, and the trim of
  the note's first quarter sets it aside. With too many pieces, neighbours
  merge by the jump where they meet within one line (a long glide meets its
  note) and by their medians across a silence. With no clear steps a pattern
  is split by time, and that note carries flag 4 ("split by time"). Three
  notes sung for four leave the fourth `missing`, never shifted.
- **Wide vibrato** (red-team finding). On the raw line a trained singer's
  ±80–100 c vibrato read as steps: 2–4 of 48 pattern notes unmeasured and
  others stored 416–607 c off; with the simpler splitter below, an amateur's
  ±50 c did (up to 478 c). On the smoothed line, on main's detector
  (`node qa/eval/pitch-check-sweeps.mjs`: synthetic woman, 6 patterns ×
  apart/legato × 8 vibrato phases; single notes 5, 45 and −100 c off at the
  same 8 phases):

  | Vibrato | Pattern notes measured | Off by over 25 c | Worst / mean | Single notes, worst |
  |---|---|---|---|---|
  | ±50 c, 5 Hz | 384/384 | 0 | 1.6 / 0.4 c | 0.9 c |
  | ±50 c, 6.5 Hz | 384/384 | 0 | 1.5 / 0.4 c | 0.8 c |
  | ±80 c, 5 Hz | 384/384 | 0 | 1.9 / 0.4 c | 1.1 c |
  | ±80 c, 6.5 Hz | 384/384 | 0 | 3.6 / 0.4 c | 0.9 c |
  | ±100 c, 5 Hz | 384/384 | 0 | 1.7 / 0.4 c | 1.3 c |
  | ±100 c, 6.5 Hz | 384/384 | 4 | 581 / 2.9 c | 0.8 c |

  With the plain mean of the central half (before 2026-12-15) the pattern
  notes read 6.2–28.9 c worst and 1.9–10.3 c on average, and one ±100 c,
  5 Hz note was over 25 c. **Known limit:** a fast ±100 c vibrato (2 semitones peak to peak)
  over a one-semitone step can move a note's boundary, and 3 of 384 notes
  took a neighbour's pitch (up to 578 c). The earlier table, read at one
  phase, did not show it. Professional opera singers average about ±71 c
  (Prame 1997); beginners, the check's audience, far less. Past ±1.5
  semitones (±150 c) the stray width cuts the vibrato's peaks and single
  notes read up to 30 c off.
- **Scoops** (red-team finding). Before glides were joined, a 100 ms scoop
  from 1.5 semitones under each note became a note of its own and pushed the
  real ones onto the wrong targets: 3 of 48 pattern notes unmeasured and one
  stored 273 c off where 0–60 c was sung. On main's detector
  (`node qa/eval/pitch-check-sweeps.mjs`: 6 patterns × apart/legato × 2
  seeds, 0.6 s notes, 96 notes a row):

  | Scoop | Man (at 50): off by over 25 c, worst | Woman (at 62): off by over 25 c, worst |
  |---|---|---|
  | 150 ms from −200 or +150 c | 0, 3.7 c | 0, 3.9 c |
  | 200 ms from −200 c | 0, 9.3 c | 0, 10.4 c |
  | 250 ms from −200 c | 0, 17.8 c | 0, 21.6 c |
  | 250 ms from +150 c | 0, 14.4 c | 0, 17.1 c |
  | 250 ms from −150 c | 2, 74 c | 4, 425 c |
  | 300 ms from +150 c | 0, 23.5 c | 12, 576 c |
  | 300 ms from −150 c | 9, 557 c | 22, 427 c |

  Up to 150 ms a scoop changes nothing. From 200 ms its tail reaches the
  central half and pulls the note toward where it started, which is what was
  sung there. **Known limit:** from 250 ms (as long as the shortest
  measurable note, 42 % of a 0.6 s note) a scoop can be kept as a note and
  the notes after it take their neighbours' targets: 1 trial in 24 at 250 ms
  from −150 c, up to 23 % of notes at 300 ms. Main's detector reads about
  30 ms into each "du", so an 80 ms gap between notes leaves under the 60 ms
  that splits a voiced run, and one answer is one line whose boundaries the
  steps alone must find; a 30 ms run gap was tried and moved the 300 ms rows
  from 84 to 65 of 576 notes, too little for another rule. The pilot's
  recordings will show how often real learners scoop that long.
- **Slow devices.** The app reads the pitch once per drawn frame, so how many
  readings a note gets depends on the device. Each reading counts the wall
  time since the one before (capped at 200 ms, a stall), not the engine's
  frame time, which stops at 50 ms and made a slow phone's 0.5 s note read as
  0.25 s, "too short". A note read fewer than 11 times a second is `few`:
  readings that sparse land near one phase of a 5–7 Hz vibrato. Synthetic
  sweep (±30 c vibrato at 4.5, 5.5, 6.5 and 7 Hz, 192 pattern notes and 24
  single notes per rate, the app's detector):

  | Frames a second | Pattern notes, worst / mean error | Single notes, worst / mean |
  |---|---|---|
  | 57 | 6.3 / 2.4 c | 1.6 / 0.6 c |
  | 19 | 7.0 / 2.5 c | 2.2 / 0.9 c |
  | 14 | 8.0 / 3.0 c | 1.7 / 0.5 c |
  | 11.5 | 7.7 / 2.4 c | 2.5 / 1.0 c |
  | 9.6 | 23.9 / 3.5 c without the rule; `few` with it | 3.6 / 1.8 c; `few` |
  | 8.2 | 24.8 / 6.6 c without the rule; `few` with it | 6.4 / 2.2 c; `few` |

  At 11.5 frames a second or more the check measured as well as at 57; below
  it a note is "no medido", never a number up to 25 c off. (This table is
  from before the pattern notes' vibrato fit, when every pattern note took
  the plain mean. The fit needs about 23 readings a second, so since it a
  pattern note read at 11–23 a second keeps the plain mean and is `sparse`,
  above.) The record keeps
  the device's mean frame time (`env.frameMs`) and the share of the check
  spent in frames under 11 a second (`env.slowShare`), so the pilot can set
  checks from struggling devices apart. A check left without an
  outcome by slow readings says so ("Cierra otras apps y pestañas"), not "find
  a quieter room".
- **Error criterion:** a note within ±50 c is correct (the SSAP's; its
  automated error rates matched hand-coded analyses at r(27) = .92 in ideal
  conditions and r(68) = .85 in a classroom, Pfordresher & Demorest 2020).

## 4. Outcome and change

- **Outcome:** mean absolute note error (cents) and the share of measured notes
  within 50 c, over the 34 scored notes (the practice pattern left out). Also
  per block (voice model, piano, patterns) and the mean signed error (the lean).
- **MDC95 = 18 c** (provisional). From `qa/eval/pitch-check-retest.mjs`: 30
  synthetic singers in three tiers (accurate 20 ± 10 c, moderate 50 ± 25,
  poor 120 ± 60), each run twice through the app's own detector:
  pooled SD of differences 9.0 c, SEM 6.3 c, **MDC95 = 1.96·√2·SEM = 17.6 c**,
  ICC(2,1) = 0.972 (Weir 2005; Shrout & Fleiss 1979, whose worked example the
  test reproduces at .29). By tier: 5.4 / 16.7 / 26.1 c (on main's detector
  of December, with the tapered mean on single notes and the vibrato fit on
  pattern notes; 17.5 c with the plain mean on patterns, 17.6 c before the
  taper). Rounded up to 18.
- **A change counts** only when it is larger than both the MDC95 and this
  learner's own noise, 1.96 standard errors of the difference of the two means
  from each check's note-to-note spread. Anything smaller reads "sin cambio
  medible", with no up or down arrow.
- **When to repeat:** 14 days or more after the last check. Sooner, a change is
  mostly retest familiarity and day-to-day noise.

## 5. Records and sync

- Stored per profile (`vt_pitch_checks_v1`, synced as `pitchChecks`): protocol,
  key, duration, environment (processed input, sample rate, the mean frame
  time `frameMs`, the share in slow frames `slowShare`), the summary, and
  **every note** packed as `[target, raw cents, absolute cents, voiced ms,
  spread, flags, reason]` (about 2 KB a check; `trialsOf` reads them back and a
  test proves `summarize(trialsOf(record))` equals the stored summary).
- 12 checks kept: the newest and always the first with an outcome (the
  baseline). Two devices merge by id; the union is trimmed the same way.
- Why packed: a profile syncs under 512 KB and the write as a page closes under
  60 KB (`KEEPALIVE_MAX_BYTES`). 24 checks as objects were about 170 KB.

## 6. Practice notes: s9, the scales, hum targets

- Each note gathers its raw voiced frames from the first sung one. A note that
  has not locked **5 s** after that moves on (s9 through
  `PitchGame.timeOutChallengeNote`, the stones through `advance`), and every
  note, locked or not, is measured target-blind like the check.
- The take keeps them in History as `pitch: { v: 1, n, notes: [[target, raw,
  flags]] }`, flags 1 = timed out, 2 = sung while the app's own sound played
  (a speaker can bleed into it; the note is kept and flagged, not dropped: on
  the scales the reference rings through most of every note). The 10 newest
  takes of an exercise keep their notes (about 1 KB each).
- The review now reports the median offset over every note sung, says how many
  notes did not lock, and shows a timed-out chip without its ✓. A root counts
  for the "roots" metric only when every note locked, as before.
- A frame with no pitch after a note's first sung frame is kept without one
  (its time, not a reading), so a dropout does not squeeze the time the fit
  reads the vibrato against (section 3, since 2026-12-15).
- These are still practice numbers, measured with feedback on screen. They are
  never the learning outcome.
- **Limitation:** notes are kept when the take ends through Stop (the path that
  saves the take). A learner who leaves the page mid-take keeps neither the
  take nor its notes, as before.

## 7. Where the number is used

| Place | What it shows |
|---|---|
| Historial card | Last result (mean error, % within 50 c) and the change since the previous check, MDC-gated |
| Score card of a pitch exercise (the arrow) | The check's change with its arrow, or why there is none yet |
| Pro tip (`VTValuePulse.coachFocus`) | Take the first check / repeat it / its result |
| Any later guarantee | Must cite `VTPitchCheck.outcome()`: baseline vs latest valid check, change beyond the MDC95. No other number in the app measures learning. |

**What the first load carries.** The record and its numbers
(`js/pitch-check.js`, 4.0 KB gzip) and the door (`js/pitch-check-entry.js`:
Historial's line and the buttons, about 1 KB) run in the page's core bundle,
because sync, the Pro tip and Historial read them before anything is opened.
The dialog (`js/pitch-check-ui.js`, 7.3 KB) runs in the exercise runtime
(docs/71), fetched once the app is ready. A tap that comes before the runtime
marks its button busy and hands its open to the app's one wait for the
runtime (`whenRuntime` in `js/app.js`, shared with the exercises, the
voice-type finder and the report form): it says "Cargando el chequeo…" after
300 ms, opens the check once the runtime has run and takes the line back;
the last open asked for wins and another page cancels it; a failed or stale
fetch says so in the check's words (`toast.check*` in `js/i18n.js`), and so
does a runtime that came without the dialog (browser test with the runtime
held, refused, and served without the dialog; mutants PU17–PU20).
Measured with `npm run perf:budget` on one machine, alternating runs: main
3585–3628 ms ready (353.2 KB), this branch with every file in the core
3670 ms (365.5 KB), with the dialog in the runtime 3635 ms (359.9 KB);
budget 3700 ms. CI read main at 3614 ms (±12). With #106's budget of
3500 ms, on the merge of #108 and score integrity (e9ea0c7), alternating
runs: the tip 3333–3358 ms (311.8 KB), this branch 3374–3384 ms (318.2 KB).

## 8. Trade-offs and what an expert would reject

1. **Shortened SSAP (one repetition per pitch).** A psychometrician would ask
   for the full 10+10+6. Rejected for now by the brief's 3 minutes; the cost is
   a larger SEM, which the MDC already carries. The pilot can test the long form.
2. **Synthetic voice model.** A singing researcher would use recorded voices:
   timbre matching affects accuracy (voice models are harder for some
   learners). Kept synthetic to ship no recordings; the per-block outcome keeps
   voice-model and piano scores apart so a later recording swap is visible.
3. **Synthetic MDC.** It models the detector and a singer's note-to-note scatter,
   not day-to-day change, fatigue or practice effects. Real MDC from the pilot
   replaces it; until then 18 c is labelled provisional in code and here.
4. **Mean instead of the SSAP's median** (section 3): justified by the vibrato
   bias measured here; a deviation a reviewer must know about.
5. **Abstention over imputation.** Fewer numbers for quiet or noisy learners;
   in exchange, no number built on silence. The 60 % rule can leave a learner
   with "no hay resultado"; the screen says why and how to retry.
6. **Processed input (AGC, noise suppression) is recorded, not refused.**
   Gain control does not move F0, and loudness is not used. Noise suppression
   can cut a held note (a steady tone looks like noise to it), which shows as
   unmeasured notes rather than wrong cents; the record keeps the flag so the
   pilot can compare processed and unprocessed checks. Not yet measured.
7. **Practice notes flagged, not cleaned, for speaker bleed.** Dropping every
   frame while the piano rings would drop most scale notes; the flag lets a
   later analysis exclude them.
8. **Time-out 5 s.** Long enough for a learner who scoops and settles (the
   synthetic follow singers lock in about 1 s), short enough not to stall a take
   on a note the learner cannot find. A learner who stops singing is never
   timed out (the clock starts at the first sung frame).
9. **No analytics.** The check's results stay in the learner's profile; nothing
   is sent anywhere else.
10. **Retest familiarity.** Taking the same 16 items again can raise scores
    without learning. The 14-day rule and the MDC reduce it; only the pilot's
    control group can size it.
11. **Slow devices abstain.** An audio engineer would read the pitch on the
    audio thread (an AudioWorklet), at a fixed rate whatever the screen does.
    The app's detector runs once per drawn frame, and moving it is a change to
    every mode. Until then a device under 11 readings a second gets "no
    medido": fewer numbers on old phones, never a biased one.
12. **A tapered mean on single notes.** A speech scientist would estimate the
    vibrato's period and average over whole cycles. The Hann taper needs no
    period estimate (none is reliable over 3.5 cycles) and leaves under 1.5 c
    of a ±100 c vibrato at any phase; it spends a 1.5 times wider noise band,
    so a steady note's random error grows by about 1.2 times, and the retest's
    MDC95 moved from 17.6 to 17.5 c, within its own noise. Pattern notes get
    the fit below (under two cycles the taper leaks more).
14. **A vibrato fitted out of pattern notes.** A statistician would ask
    whether a four-unknown fit through a dozen readings overfits. Where no
    vibrato is sung it costs little: on readings with ±5–10 c of noise and no
    vibrato the centre's random error grew by 1–3 % (rms 1.27 → 1.31 c at
    17 ms frames), and on the synthetic retest the MDC95 moved 17.5 → 17.6 c,
    within its noise. Where a vibrato is sung it is the difference between a
    number and a guess: a ±100 c vibrato's pattern notes 28.9 → 1.7 c worst.
    A rate outside 3.5–9 Hz is never fitted (a slow wobble, a drift and a
    tremor keep the plain mean exactly), so the fit cannot make those worse.
    Not fixed here, and the same before and after: a note whose pitch drifts
    across it, read on uneven frames, can be 4 c off, because the central
    half is chosen by count, not by time.
15. **A dropout's time in the fit, not in the taper.** A signal-processing
    engineer would place every reading at its clock time, and the fit now
    does (exact on the synthetic dropout traces, where squeezed time left a
    527 ms note with a ±100 c vibrato and seven dropouts p95 25 c off, up to
    65 c, and the plain mean p95 40 c). They would ask the same of the taper. Measured, it does not pay: a
    dropout breaks a Hann window wherever it falls, and at clock times a
    1.5 s single note with 30 of 90 frames dropped read p95 19.5 c off
    against 18.8 c on voiced time, so the taper keeps voiced time and single
    notes read as on main. The cost, the same before and after: such a note
    with a ±100 c vibrato and 15 of 90 frames dropped is p95 11.5 c off
    (18.8 c with 30). The fit would take that out too, but a real vibrato's
    rate and depth drift over two or more cycles, so moving long notes to it
    needs its own evidence: a follow-up, not this fix. On s9 a note that
    times out keeps the silences within it on its clock; its central half is
    still chosen by count of voiced readings.
13. **The dialog off the first load.** A web-performance engineer would load
    an interaction's code on that interaction. The cost: a tap in the first
    seconds, or by a visitor who asked to save data (whose runtime comes only
    on demand), waits for the runtime, with the button busy and a "Cargando"
    line. The gain: 7.3 KB of gzip and about 35–50 ms off a first load 30 ms
    under its budget.

## 9. Tests and mutants

- `tests/node/pitch-check.test.mjs` (17): synthetic singers (man and woman, ±25 c
  vibrato, three seeds) at 5, 20, 45, 60, 100, −45 and −100 c stored within
  3 c; target blindness; octave-down answers; patterns within 4 c apart and 5 c
  legato; three notes for four; monotone answers; a note held half on each of
  two pitches stored at one of them; abstention; outcome;
  MDC/own-noise bar; ICC and MDC formulas; key; plan; records (baseline kept);
  packed records round-trip to the same outcome in < 2.6 KB; practice rows;
  what the app may say about progress (first, wait, repeat, result).
- `tests/node/pitch-check-robust.test.mjs` (5): the device read at 11.5–19
  frames a second measures the same notes, at 8–10 every note is `few`; a
  stray octave reading between notes starts no note; a scoop of 100–150 ms
  into each note stays with it (within 5 c), one of 250 ms keeps its target
  (a man's every note within 25 c, a woman's in 23 of 24 trials, and the
  trial that tells the junction from the medians); a ±50–100 c vibrato is one
  note (patterns within 25 c, single notes within 2.5 c at any of four
  phases). Its own file so the mutants it alone catches (PK21, 22, 25, 26,
  27, 29, 30) run it, about 21 s, and the rest the faster file.
- `tests/node/pitch-check-focus.test.mjs` (3): the Pro tip speaks from the
  check alone (no arrow inside the bar, no singing check for a learner with no
  pitch exercise).
- `tests/pitch-check.spec.js` (10): no feedback on any frame (and the stored
  notes within 3 c, or 5 c for a `sparse` one, the flag checked against the
  test's own count of readings, PU24); a device at 14 frames a second
  stores every note within 5 c and its pattern notes as `sparse`, its single
  notes not (PU23); one at 7 frames a second stores no number, says why and records
  `slowShare` ≥ 0.9; a silent
  learner with the speaker in the microphone stores no note; closing keeps
  nothing; a refused microphone, and Try again back on the intro; a tap
  before the exercise runtime has arrived opens the check once it has run, and
  a failed fetch or a runtime without the dialog says so; Historial.
- `tests/pitch-notes.spec.js` (2): s9 and s10 with a singer 5–100 c off store
  every note within 3 c, time-outs flagged, locked notes not.
- `tests/node/pitch-check-short-notes.test.mjs` (4, about 2 s): the CI
  failure of 2026-12-15 (the browser singer's ±10 c pattern at frames of 17
  or 35 ms, 300 draws, every note within 3 c; 54 notes over 3 c before the
  fix); a ±100 c vibrato at 4–8 Hz and 12 phases within 1 c; a 3 Hz wobble,
  a 10 Hz tremor and a drift keep the plain mean exactly; a slow phone's few
  readings keep it too. Since round 7 (8, about 2.5 s), four on dropouts:
  the review's trace stored at 30 c (57.7 c with dropouts cut out of time)
  and 200 placements of seven dropouts within 0.5 c; 100 patterns with six
  dropouts a note, every note within 0.5 c; 238 ms sung across 374 ms is
  too short, and a 408 ms central half stretched to 680 ms is still fitted;
  s9's note feed given the review's trace frame by frame stores 30 c.
  Since 2026-12-24 (9): a central half of 5 readings is `sparse` and one of
  6 fitted, at 6 phases, a long note tapered and a flat one `mean`, and the
  record keeps the flag. Mutants PK32–PK44 run it alone.
- `qa/mutants/pitch-check.mjs`: sets `pitchcheck` (41 Node mutants, PK1–PK44 without PK23, PK24 and PK28;
  7.8 s each) and `pitchcheckui` (25 browser mutants, PU1–PU25; about 26 s each); every one killed
  locally on main eb55f1a merged, and again on the merge of #108 and score integrity e9ea0c7 (PU21 and
  PU22, the specs' own re-measure, on 7bc12bd with it; PU25, its stop at the first steady run, on a037b3d6 with
  it, 2026-12-24).
- **Load precondition.** The two tests with a cents bound on a full-speed
  device first check `env.slowShare` ≤ 0.05. Eight browsers on four cores
  spent 9–64 % of a check in frames under 11 a second; there the tests stop
  with "precondition … unverified, not a pass" instead of a wrong cause. Two
  browsers (CI's `--workers=2`) spent 0–1 %. Since 2026-12-17 such a run is
  measured again, up to three runs, and only a run that met the precondition
  is judged (`steadyCheck`; PU21, PU22 and PU25 run its own two tests). CI's slowest
  runners left 6 and 9 %, and a run at 12 % here missed a note by 4 c, so the
  limit stays (docs/issues/nightly-flakes-2026-12.md, 22).

## 10. The pilot (the only evidence of validity)

None of the tests above shows that the check measures learning. That needs
Pablo's pilot with 20–30 beginners:

1. Two checks 1–3 days apart before any training: the real MDC95 and ICC(2,1)
   (replace `MDC95_CENTS` and the provisional note).
2. A teacher or the full SSAP scores the same learners once: concurrent
   validity of the short form.
3. Four to six weeks of practice (s9, scales), a check every two weeks; a
   no-practice or other-skill group for retest familiarity.
4. Report: change beyond the real MDC per learner, not only group means.

## 11. Round record

- **Root cause (s9 and scales censoring):** the only stored pitch number was
  the gate's in-band median, which exists only for notes that lock inside the
  band. Shared path: every mode built on `NoteGate` + "advance on lock"
  (pitchMatch, scaleSteps, humTargets). Sibling modes reviewed: pitchChord
  (s2) and pitchSong (s3) count landings, not intonation scores; left as they are.
- **Shared-path regressions checked:** practice summaries and metric patches
  (`accuracy`, `intonation`, `roots`, `targets`), the s9 chips and header
  count, the scale chips and pass header, History entries and sync of takes.
- **Simulated source drift:** an older client merging a profile with
  `pitchChecks` (kept by the worker's unknown-field rule and by its own merge),
  a malformed check (dropped by `normalizeCheck`/`isRecord`), more than 12
  checks from two devices (baseline kept), a page without
  `js/pitch-check.js` (practice modes store no notes and keep working).
- **Root cause (a check test failing under load, "note 2 measured (short,
  238 ms voiced)"):** the check summed the engine's frame time, which stops
  at 50 ms a frame, and confirmed a pitch step by frame count. Eight parallel
  browsers drew about 10 frames a second, so a 520 ms note summed to under
  250 ms. First hypothesis (raise the core's cap from 100 to 200 ms) did not
  reach it: the cap that mattered was the engine's, upstream in the frame.
  Fixed by the wall time the engine already gives (`wallDtMs`, as
  voice-features.js and guided.js use), a step confirmed in time, a stray
  reading kept out of the next note, and the 11-readings-a-second floor. The
  practice notes (`pzNoteFeed`) take the same wall time.
- **Shared-path regressions checked:** the warm-up's comfortable pitch and the
  practice notes go through the same `measureNote`, so a slow device now gets
  no comfortable pitch (the key falls back to the previous check's or C3) and
  practice notes with no number (`few`), both by design.
- **Root cause (scoops):** segments were cut wherever the pitch stepped, and a
  glide onto a note is a step; nothing told a glide from a note but length,
  and the 100 ms floor let a 100–250 ms scoop stand as a note. Found by the
  red-team pass on beginners' singing (a scoop is among the commonest onset
  errors of untrained singers), not by any earlier test: every synthetic
  singer started each note on pitch. Fixed by `joinGlides`; test and mutant
  PK25.
- **Root cause (wide vibrato):** steps were looked for on the raw pitch line,
  where a ±80–100 c vibrato crosses 60 c from the note's median for longer
  than a step needs, most of all early in a note while its median is still
  moving. Fixed by finding steps on a 180 ms running median (PK26), the stray
  width at 1.5 semitones (PK27), and merging by the jump where two pieces
  meet within one line (PK29, a 250 ms scoop).
- **Rules removed because no test could tell them apart:** once the line was
  smoothed, three earlier rules changed no result in any sweep (frame rates,
  scoops, vibrato, an adversarial set of 384 notes): a guard that kept a
  stray reading out of the next note (the running median already drops it),
  a step confirmed over 67 ms and two readings (the 180 ms window already
  is that time), and a half-semitone weight on silences when merging (7
  against 9 misassigned notes of 384, no case a test could hold). The
  splitter is now one comparison per reading. Mutants PK23, PK24 and PK28
  retired with them.
- **Red-team passes (this round):** (1) beginners' singing: scoops, fixed;
  (2) trained singing: ±50–100 c vibrato, fixed; (3) devices: slow and
  loaded frame rates, fixed, with the record keeping `frameMs` and
  `slowShare`; (4) honesty of the screen: a slow device was told to find a
  quieter room, now told why; (5) data: the new `env` fields and reason
  `few` pass `normalizeCheck` and older readers unchanged (an unknown reason
  string reads as not measured), about 30 bytes a check.
- **Aesthetic passes (this round):** desktop 1280 px, phone 375 px, 320 px
  reflow (400 % zoom) with the keyboard, English. One fix: on a phone the
  per-block rows broke unevenly ("Con piano" alone on two lines); each row
  is now two columns and its value breaks only between "45¢ · 100 %" and
  "a menos de 50¢". No horizontal scroll at 320 px; the dialog scrolls
  inside its card.
- **Round 4, main eb55f1a merged (bundles #76, the new detector, 232
  commits).** Eleven files conflicted; main's bundles took the page's
  scripts, and the check's files joined `qa/bundles.json`.
  - **Root cause (a vibrato test red after the merge):** single notes on a
    ±100 c, 5 Hz vibrato read 6.2–6.3 c off against a 6 c bound. The plain
    mean of 3.5 vibrato cycles leaks up to 9 c by phase alone; the old
    detector had read it at a lucky phase. Fixed by the taper (section 3),
    with the test now at four phases and 2.5 c (PK30).
  - **Root cause (a mutant that survived, PK29):** main's detector reads about
    30 ms into each "du", so the gaps between notes fell under the 60 ms that
    splits a run, the long-scoop test's trials no longer reached the merge it
    guards, and a woman's trial in 24 lost a note to her scoop. The test now
    holds the trial that tells the rule apart and states the woman's rate;
    section 3 gives the 250–300 ms limit.
  - **Red-team passes:** (1) singing: a note held half on each of two pitches
    was stored 6000 c off, fixed (PK31); (2) trained singing at 8 vibrato
    phases: the ±100 c, 6.5 Hz pattern limit found and stated; (3) the first
    load: every check file in the core put the page at 3670 ms of a 3700 ms
    budget, the dialog moved to the runtime; (4) the new path: a tap before
    the runtime did nothing on a Save-Data visit, now it waits and says so,
    and a failed fetch, or a runtime without the dialog (which first opened
    nothing and said nothing), says so (PU17–PU19); (5) state: Try again showed the
    intro while the check stayed in `error`, fixed (PU16), and the check got
    its own machine in the state-machine atlas (P14 of
    docs/state-machines/practice-and-modes.md) with M7's time-out state.
  - **Shared-path regressions checked:** sync's handover list (VTY29 and its
    test re-anchored on the list with `pitchChecks`), the coach tips' new
    shape (`weakestSelf`), `paintScore`'s helpers against main's
    complexity baseline (two stale entries pruned, none added), the
    promise-guard pin of `renderValuePulse`, the runtime gate's spec.
  - **Simulated source drift:** the dialog's file missing from the runtime
    (the buttons say the check could not load and Historial's line is still
    written; browser test), a page whose runtime is of another build (the
    skew message, by reading), the record's file missing (no card line and no
    check, sync falls back to 24 checks, the Pro tip to the tips before; by
    reading).
  - **Aesthetic passes:** 1280 px, 375 px in Spanish and English, 320 px
    reflow, each with the runtime held. Two fixes: the tapped button showed
    no change while the toast said "Cargando" at the top of the screen, away
    from the thumb (it now dims, with a progress cursor, `aria-busy`); and the
    "Cargando" line stayed over the opened dialog for 8 s (taken back on
    open, PU20). No horizontal scroll at 320 px.
- **Round 5, #108's head b1bbf671 and score integrity e9ea0c7 merged
  (groups 3 and 4 with #106, mic honesty, score integrity).** The check's door
  now hands its open to the app's one wait for the runtime (`whenRuntime`,
  `js/app.js`), so the app keeps one wait: its own token, toast and take-back
  are gone, and its words are `toast.checkLoading`, `toast.checkFailed` and
  `toast.checkUpdated` in `js/i18n.js`.
  - **Root cause (a copy test red after the merge):** the sound-failure line
    said "Sube el volumen del dispositivo". Mic honesty's test forbids it
    (a louder speaker is more piano in the microphone, docs/75), and it was
    wrong on its own: `fail("sound")` comes from the audio engine not
    starting, never from the volume. It now says to try again and reload.
  - **Root cause (a mutant anchor gone, PU10):** score integrity rewrote the
    progress line around `VTMetrics.change`. The pitch rule is now one line
    before theirs: a pitch take's change of a point or more reads "→", and a
    smaller one keeps their "about the same", so the line never claims
    sameness for a two-point change and never shows a take's arrow.
  - **Root cause (a merge step that would have lost the check):** taking the
    generated side of `index.html` dropped the check's markup with the
    hashes. Caught by counting the markup before staging; the conflicts were
    hashes only, so our side was kept and the build rewrote them.
  - **Red-team passes:** (1) another page during the wait: the check does not
    open there and the busy mark goes (script, runtime held); (2) a later open
    during the wait: it wins, the check stays closed, the busy mark goes;
    (3) a failed or stale fetch and a runtime without the dialog: the check's
    words, not the exercise's (PU18, PU19); (4) the score card of a pitch take
    under one point and over it ("about the same", "→"; tests/pitch-notes and
    tests/score-integrity); (5) the Pro tip: the check's line still comes
    before the coach's tips, with gap 6's hold focus gone.
  - **Shared-path regressions checked:** `stopPractice` keeps the take's notes
    and logs the mode's hold; `takeEntry` keeps `keepPitch` and score
    integrity's `ratingFields`; the runtime gate, the voice-type finder's and
    the report form's waits (runtime-gate spec); score integrity's spec.
  - **Simulated source drift:** `VTApp` without `whenRuntime` (a page without
    the app): the door opens the dialog if it is there and says the check
    could not load if not (by reading); the runtime without the dialog
    (browser test).
  - **Aesthetic passes:** the wait at 375 px in Spanish (the dimmed button,
    the line in the toast's usual place); the sound-failure screen's new words
    at 320 px (no horizontal scroll, both buttons on one row); the intro in
    English at 1280 px; Historial's card in English at 375 px after two
    checks. Nothing to fix.
- **Round 6, 2026-12-15, a red run in CI (group 6's gate, run 49461408840,
  browser (5)).** `tests/pitch-check.spec.js` stored a note sung 60 c off at
  63.3 c, over its 3 c bound; it had passed on main and 10 of 10 times
  locally.
  - **Root cause.** The record in the run's trace: frames 26 ms on average
    (17 on a steady runner), `slowShare` 0, the note's full 522 ms voiced, a
    5 c spread. So not a leak from the next note (the first guess: a leak
    would shorten or widen the note) and not a slow device: the singer's
    ±10 c vibrato, averaged over 1.4 cycles by a plain mean (up to 2.2 c by
    phase alone), with uneven frames bunching the readings at one phase. In
    simulation (the app's detector, frames of 17 or 35 ms at random) 12 % of
    draws had a note over 3 c, up to 5 c; with the vibrato off, none over
    2 c. The test's precondition counts frames under 11 a second, and these
    were not.
  - **Routes compared.** (a) Loosen the test to 5 c, or make its
    precondition require 60 frames a second: rejected, a phone's jank is real
    and the product would keep a 5 c error the test stops seeing. (b) Weight
    each reading by its frame time: 12 % → 7 %, still over. (c) Pick the
    central half by time, not count: no better on vibrato. (d) Fit the
    vibrato: none over 3 c, kept, with the plain mean wherever the best rate
    is at the edge of 3.5–9 Hz (a 3 Hz wobble was 4.5 → 7.8 c without that
    rule) or the readings are too few.
  - **Proof.** `tests/node/pitch-check-short-notes.test.mjs`, red on main (54
    notes over 3 c in 300 draws; a ±100 c vibrato 22 c off), green on the fix;
    PK32–PK35 killed. In the browser, the spec's 3 c test repeated 12 times
    at a time under two CPU burners and four workers, alternating: main had a
    note over 3 c in 3 of 19 verified runs (3.5, 3.6 and 5.4 c), the fix in 0
    of 33; the rest stopped on the precondition, unverified.
  - **Red-team passes:** (1) a slow wobble, a tremor and a drift keep the
    plain mean exactly (test); (2) a slow phone's few readings keep it too
    (test), and the 11–19 frames a second sweep still holds; (3) noise with
    no vibrato: the centre's random error 1–3 % larger, the retest's MDC95
    17.5 → 17.6 c; (4) scoops: the sweep's 150 ms scoops 3.7 → 1.4 c worst,
    the longer ones unchanged; (5) cost: 0.9 ms to score a pattern trial.
  - **Shared-path regressions checked:** s9 and the scale steps measure
    their notes with the same `measureNote` (tests/pitch-notes.spec.js, 3 c,
    passes); single notes keep the taper (their tests unchanged).
  - **Simulated source drift:** a check stored before this change and one
    after are compared as they are: for a learner with a ±50 c vibrato the
    old pattern notes carried up to 11 c of random phase error (5.5 c on
    average), which can move the mean error by about 3 c, under the 18 c
    MDC95. The record's format is unchanged.
  - **Aesthetic passes:** none needed; nothing on screen changed.
  - **Known limit, not fixed here:** a note whose pitch drifts across it,
    read on uneven frames, can be 4 c off (section 8, 14).
- **Round 7, 2026-12-15, a review finding on the group-7 tip (Codex, PR
  #123, on round 6's fit).** A note with dropouts was fitted against
  squeezed time.
  - **Root cause.** `voicedOf` set the unvoiced samples aside and the fit
    timed each reading by summing the voiced readings' frame times, so a
    dropout was cut out of the time axis and the fitted vibrato ran out of
    phase with the readings. Verified: the review's numbers reproduced (a
    trace with dropouts at frames 8, 9, 18–20, 26 and 28 reads 57.7 c on
    round 6, 41.6 c on main, 30 c sung). Two other paths lost the time
    before `measureNote` saw it: a pattern's cut (`runsOf`) keeps only
    voiced samples, and s9's and the scales' feed dropped pitchless frames.
  - **Routes compared.** (a) Real time in `measureNote` only, as the review
    asked: fixes a note measured alone, but a pattern's notes and s9's
    arrive with their dropouts already gone, so most short notes would keep
    the defect. (b) Keep the unvoiced samples inside a pattern's runs: the
    step finder and the merge read every sample's pitch, so each would need
    a rule for samples with none. (c) Stamp each sample's time on the
    answer's clock before the cut, and keep a pitchless frame in s9's notes:
    chosen; `measureNote` uses the stamps when every voiced sample has one,
    else its own clock over the samples it is given. The taper at clock
    times was tried and rejected (section 8, 15).
  - **Proof.** Four tests in `tests/node/pitch-check-short-notes.test.mjs`,
    red on round 6's code and each red on its mutant: PK36 (dropout time cut
    out), PK37 (a pattern timed after its cut: 352 of 400 notes over 0.5 c,
    up to 16 c), PK38 (dropout time counted as voiced), PK39 (the taper's
    two cycles judged on the stretched span: 4–16 c off), PK40 (s9's feed
    dropping a dropout's frames), PK41 (a pattern's stamps ignored). Set
    `pitchcheck` 38 of 38 killed, 7.8 s each. In simulation, 527 ms notes
    with seven dropouts and a ±100 c vibrato: round 6 p95 25 c, up to 65 c,
    main p95 40 c, the fix 0.0 c; patterns with six dropouts a note (±60 c):
    round 6 p95 12.7 c, main 18 c, the fix 0.0 c.
  - **Red-team passes:** (1) dropout time counted as singing: the floors
    count voiced time only (test, PK38); (2) a dropout stretching a central
    half past the taper's two cycles: still fitted (test, PK39); (3) the
    pattern path and s9's path, which lose the time before measuring: both
    stamped or kept (tests, PK37, PK40, PK41); (4) silence before a note in
    s9 is no part of it (test); (5) a long single note: the taper reads as
    on main to the last bit at every dropout count tried; (6) s9's 600-frame
    cap now counts pitchless frames too: a 5 s time-out at 120 frames a
    second still fits. PU5 (s9 keeps only frames near the target), its
    anchor moved, still turns tests/pitch-notes.spec.js red (a note sung
    45 c off stored at 38.2 c).
  - **Shared-path regressions checked:** single notes, the warm-up's
    comfortable pitch and every note with no dropout read as before (the 17
    measurement tests, the 5 robustness sweeps and the round-6 tests pass
    unchanged); s9's and the scales' stored rows are unchanged in format.
  - **Simulated source drift:** a sample with no `at` (a caller that never
    stamps) is timed on `measureNote`'s own clock over what it is given;
    stamps are used only when every voiced sample carries one, so a mix
    cannot interleave two clocks.
  - **Aesthetic passes:** none needed; nothing on screen changed.
