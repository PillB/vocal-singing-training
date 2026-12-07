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
  from the central half's median are strays and set aside; a semitone cut the
  peaks of a ±100 c vibrato on one side and left single notes 17–19 c off.
- **Mean, not median.** The SSAP takes the median. On synthetic voices with
  ±25 c vibrato the median of 1–2 cycles cut mid-cycle sat up to 4.5 c off; the
  mean of the central half, once readings over a semitone from its median are
  set aside, 1.7 c. A vibrato is heard near its mean f0 (Shonle & Horan 1980).
  Mutant PK4 restores the median and the 3 c test turns red.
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
  ±50 c did (up to 478 c). On the smoothed line (synthetic woman, 12
  patterns × apart/legato):

  | Vibrato | Pattern notes | Worst error | Single notes, error |
  |---|---|---|---|
  | ±50 c, 5 / 6.5 Hz | 48/48 each | 10 / 5 c | ≤ 1.6 c |
  | ±80 c, 5 / 6.5 Hz | 48/48 each | 17 / 11 c | ≤ 3.5 c |
  | ±100 c, 5 / 6.5 Hz | 48/48 each | 21 / 16 c | ≤ 5.2 c |

  What remains on patterns is the mean of 1.5 vibrato cycles in a 0.6 s
  note's central half: a short note with a wide vibrato has no sharper pitch
  to give. Professional opera singers average about ±71 c (Prame 1997);
  beginners, the check's audience, far less.
- **Scoops** (red-team finding). Before glides were joined, a 100 ms scoop
  from 1.5 semitones under each note became a note of its own and pushed the
  real ones onto the wrong targets: 3 of 48 pattern notes unmeasured and one
  stored 273 c off where 0–60 c was sung. Synthetic sweep after the fix (12
  patterns × apart/legato × 2 seeds, 0.6 s notes):

  | Scoop | Measured | Worst error | Hit/miss at 50 c changed |
  |---|---|---|---|
  | 150 ms from −200, −100 or +150 c | 96/96 each | 3–4 c | 0 |
  | 200 ms from −200 c | 96/96 | 12 c | 13 (notes sung 45 c off read past 50) |
  | 250 ms from −200 or +150 c | 96/96 each | 22 c | up to 34 |

  Up to 150 ms a scoop changes nothing. From 200 ms its tail reaches the
  central half and pulls the note toward where it started, which is what was
  sung there. Known limit: a glide of 250–300 ms onto two neighbours sung
  near one pitch can still take a neighbour's target (7 of 384 notes in an
  adversarial sweep of such cases); the pilot's recordings will show how
  often real learners do that.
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

  At 11.5 frames a second or more the check measures as well as at 57; below
  it a note is "no medido", never a number up to 25 c off. The record keeps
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
  ICC(2,1) = 0.973 (Weir 2005; Shrout & Fleiss 1979, whose worked example the
  test reproduces at .29). By tier: 5.5 / 16.8 / 26.0 c. Rounded up to 18.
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

## 9. Tests and mutants

- `tests/node/pitch-check.test.mjs` (16): synthetic singers (man and woman, ±25 c
  vibrato, three seeds) at 5, 20, 45, 60, 100, −45 and −100 c stored within
  3 c; target blindness; octave-down answers; patterns within 4 c apart and 5 c
  legato; three notes for four; monotone answers; abstention; outcome;
  MDC/own-noise bar; ICC and MDC formulas; key; plan; records (baseline kept);
  packed records round-trip to the same outcome in < 2.6 KB; practice rows;
  what the app may say about progress (first, wait, repeat, result).
- `tests/node/pitch-check-robust.test.mjs` (5): the device read at 11.5–19
  frames a second measures the same notes, at 8–10 every note is `few`; a
  stray octave reading between notes starts no note; a scoop of 100–150 ms
  into each note stays with it (within 5 c), one of 250 ms keeps its target
  (within 25 c); a ±50–100 c vibrato is one note (patterns within 25 c,
  single notes within 6 c). Its own file so the mutants it alone catches
  (PK21, 22, 25, 26, 27, 29) run 23 s each and the rest 5 s.
- `tests/node/pitch-check-focus.test.mjs` (3): the Pro tip speaks from the
  check alone (no arrow inside the bar, no singing check for a learner with no
  pitch exercise).
- `tests/pitch-check.spec.js` (7): no feedback on any frame (and the stored
  notes within 3 c); a device at 14 frames a second stores every note within
  5 c; one at 7 frames a second stores no number, says why and records
  `slowShare` ≥ 0.9; a silent
  learner with the speaker in the microphone stores no note; closing keeps
  nothing; a refused microphone; Historial.
- `tests/pitch-notes.spec.js` (2): s9 and s10 with a singer 5–100 c off store
  every note within 3 c, time-outs flagged, locked notes not.
- `qa/mutants/pitch-check.mjs`: sets `pitchcheck` (26 Node mutants, PK1–PK29 without PK23, PK24 and PK28)
  and `pitchcheckui` (15 browser mutants, PU1–PU15); every one killed locally.
- **Load precondition.** The two tests with a cents bound on a full-speed
  device first check `env.slowShare` ≤ 0.05. Eight browsers on four cores
  spent 9–64 % of a check in frames under 11 a second; there the tests stop
  with "precondition … unverified, not a pass" instead of a wrong cause. Two
  browsers (CI's `--workers=2`) spent 0–1 %.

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
