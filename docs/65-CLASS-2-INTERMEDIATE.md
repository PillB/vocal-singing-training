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

**State machine.** The lesson starts on the first engine frame, never in
`onStart` (Start may still be waiting on the microphone prompt). `Next`
works only while the lesson is live, so a click before Start does nothing
(mutant CB4). Every demo is scheduled on the audio clock and carries a
generation number: a stage change, Replay or Stop cuts the plan and the next
frame sees it as `cut`. After every `await` the mode re-checks that it is
still mounted and not stopped.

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
  hoarse → rest, see a doctor after three weeks; 7 or more → softer, back to
  the hum or the trill, or rest; 4–6 → the next pass with less force.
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
  harmony line) drop frames that sit on a sounding piano tone and away from
  the learner's target, and when too many are dropped they say "use
  headphones" rather than count the entry either way.

## 9. Tests and mutants

- Node: `tests/node/class-kit.test.mjs` (18), `catalog-modes-gate.test.mjs`
  (4), `skill-evidence-docs.test.mjs` (3), one per lesson mode.
- Browser: `tests/class-lessons.spec.js` (the frame), one per lesson mode,
  the "Clase 2 route" block of `tests/daily-loop.spec.js`, and
  `tests/class2-journey.spec.js`: a first visit and its Mínimo, three Clase 2
  days in one week and a comeback three weeks later, walking Inicio, Plan,
  Historial and Tu camino after every one of the 27 lesson steps and reading
  a second tab that was never reloaded. It found one wrong assumption of our
  own, not of the app: a take is kept from 30 % of its step, at most 45 s
  (`practiceCreditSec`), so a 40 s take of the trills' 3-minute step is
  correctly not counted.
- Mutants in `qa/mutants/*.mjs`, sets `lessons` (node, in the contracts job)
  and `lessonsui` (browser, in the mutation matrix). Kit and route rows:
  LK1–LK15, CS1–CS2, CR1 (node); CB1–CB4, CR2–CR6, CJ1–CJ2 (browser). Each
  was run and turned its test red.

## 10. Trade-offs, stated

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
