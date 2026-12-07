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
  voiced samples in time order, as the SSAP does.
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
  "no medido" (`silence`), a pattern note with no segment is `missing`. None of
  them is a hit or a miss. A check with under 60 % of its notes measured has
  **no outcome** ("no hay resultado"), never a number built on a few notes.
- **The app's own sound** is never the learner's note: frames while the piano
  or voice model sounds are excluded, and the answer window opens only after
  the stimulus's tail (browser test with the speaker routed into the synthetic
  microphone at full level and a silent learner: 0 notes measured; mutant PU2).
- **Patterns** are split at pitch steps (60 c held 4 frames) inside voiced
  runs; with no clear steps, by time, and that note carries flag 4 ("split by
  time"). Three notes sung for four leave the fourth `missing`, never shifted.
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
  pooled SD of differences 8.9 c, SEM 6.3 c, **MDC95 = 1.96·√2·SEM = 17.5 c**,
  ICC(2,1) = 0.973 (Weir 2005; Shrout & Fleiss 1979, whose worked example the
  test reproduces at .29). By tier: 5.5 / 16.8 / 25.9 c. Rounded up to 18.
- **A change counts** only when it is larger than both the MDC95 and this
  learner's own noise, 1.96 standard errors of the difference of the two means
  from each check's note-to-note spread. Anything smaller reads "sin cambio
  medible", with no up or down arrow.
- **When to repeat:** 14 days or more after the last check. Sooner, a change is
  mostly retest familiarity and day-to-day noise.

## 5. Records and sync

- Stored per profile (`vt_pitch_checks_v1`, synced as `pitchChecks`): protocol,
  key, duration, environment (processed input, sample rate), the summary, and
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
6. **Processed input (AGC, noise suppression) is recorded, not refused.** The
   detector reads pitch, which processing changes little; loudness is not used.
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

## 9. Tests and mutants

- `tests/node/pitch-check.test.mjs` (15): synthetic singers (man and woman, ±25 c
  vibrato, three seeds) at 5, 20, 45, 60, 100, −45 and −100 c stored within
  3 c; target blindness; octave-down answers; patterns within 4 c apart and 5 c
  legato; three notes for four; monotone answers; abstention; outcome;
  MDC/own-noise bar; ICC and MDC formulas; key; plan; records (baseline kept);
  packed records round-trip to the same outcome in < 2.6 KB; practice rows.
- `tests/pitch-check.spec.js` (5): no feedback on any frame (and the stored
  notes within 3 c); a silent learner with the speaker in the microphone
  stores no note; closing keeps nothing; a refused microphone; Historial.
- `tests/pitch-notes.spec.js` (2): s9 and s10 with a singer 5–100 c off store
  every note within 3 c, time-outs flagged, locked notes not.
- `qa/mutants/pitch-check.mjs`: sets `pitchcheck` (15 Node mutants, PK1–PK15)
  and `pitchcheckui` (9 browser mutants, PU1–PU9); every one killed locally.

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
