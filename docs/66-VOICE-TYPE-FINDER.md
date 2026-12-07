# 66 — "Descubre tu voz": the voice-type finder, its plans, and the exercise review

Rounds of 2026-12-01 (the finder) and 2026-12-07 (an audit: what a lead
scientist would ask for; §15 and §16 are new). Code: `js/voice-type.js` (measurement, estimate, plans,
what is kept), `js/voice-finder.js` (the dialog), `js/voice-share.js` (the
share image), `css/voice-finder.css`. Data: `data/voice-type-reference.v1.json`
(every anchor with its source and grade), `data/exercise-evidence.v1.json`
(the review of all 52 exercises). Tests: `tests/node/voice-type*.test.mjs`,
`tests/node/exercise-evidence.test.mjs`, `tests/voice-finder.spec.js`; planted
defects: `node qa/mutate.mjs voicetype` (Node) and `voicefinder` (browser).

## 1. What it does, and what it does not claim

People like to name their voice and share it. The finder gives them that,
honestly. In about four minutes on a phone mic it measures where a voice is
comfortable, then says which classical voice types that pattern *resembles*:
two adjacent names, a third when it is as close as the second (for example
"baritone or bass"). It names a plan of existing exercises fitted to the
measured band. It draws a share card with the names, the band lit on a
keyboard, the date and "Provisional estimate · not a diagnosis · accuracy not
yet measured". When the voice sits near none of the six types, it gives no
name at all ("No type fits clearly"), only the band and its plan.

It does not diagnose, rank or predict. A teacher usually needs months of
lessons with a coordinated voice to place a voice type. Range and register
shifts move with practice, age, fatigue, time of day and hormones. A phone
mic in a few minutes cannot do better than "resembles". The copy says so on
the result, and on the share card.

How often it agrees with a voice teacher has not been measured. The result,
the "how we work it out" text and the share card say so. §15 is the plan to
measure it, with its targets written down before any data.

## 2. Routes compared

| Route | Why it was rejected or chosen |
|---|---|
| Range quiz: sing your lowest and highest note, map to a type | Range is the least reliable cue (Doscher; Ware via Dillon). Untrained tops depend on training and nerve. It is the common app approach and the one an expert would reject first. |
| Self-report: "which singer do you sound like?" | Sounds like a quiz, measures nothing, and needs celebrity names, which the project never puts in UI, share text or analytics. |
| Timbre or formant model on the phone mic | Formant frequencies and vocal-tract length do separate types in trained singers (Cleveland 1977; Roers et al. 2009). They need a controlled vowel, a good mic and a trained voice, and there is no validated phone model. A brightness score would mostly measure the room and the mic. |
| **Chosen: several cues, weighted like a teacher listens** | The comfortable band (lowest and highest note held 1 s), the middle of a familiar song in a self-chosen key, the register shift heard both ways in a siren, and speaking pitch as a tie-break. Pedagogy ranks comfort and transition points above range (Doscher 1994; Miller 1986). Trade-off: it is slower than a range quiz (five steps, about four minutes) and still gives two names, not one. |

Two smaller choices were also compared. Showing one name was rejected in
favour of two adjacent names: one name would be wrong often and would invite
arguments with a teacher. Storing the recording was rejected in favour of no
audio at all: the result needs only notes.

## 3. What the best expert would object to, and the answer

- **"You cannot classify an untrained voice."** Agreed. The page says
  "resembles", shows two names as equals, and asks for a retest in 4–8 weeks.
  One name first ("X, also close to Y") needs all of: two years of lessons,
  a register shift heard both ways, and a retest on another day that agrees
  within 2 semitones.
- **"Sex is not a voice type."** No question asks it, and the estimate never
  reads it. The same voice gets the same answer whatever sex or gender comes
  with it (tested). Speaking pitch carries 5% of the weight, as a tie-break.
- **"A child's or changing voice must not be labelled."** Under 16, or a
  voice the singer says is changing: band and a gentle plan only, never a
  name (Cooksey 1999).
- **"A hoarse voice measures the tiredness."** A hoarse day gets no test.
  It gets rest, and advice to see an ENT doctor or a speech-language
  therapist if hoarseness lasts over three weeks.
- **"True contraltos are rare."** An untrained low women's-range voice reads
  "mezzo or contralto", mezzo first; contralto comes first only with
  lessons (Doscher 1994). The best of the other types comes first instead,
  so an untrained high voice that happens to fit contralto best reads
  "soprano or mezzo", never "tenor or contralto" (it did; §13).
- **"The label will push people to sing out of their range."** Plans follow
  the measured band, not the label. Which of the two names comes first
  changes no note of the plan (tested).
- **"A share card invites comparison and gatekeeping."** The card shows only
  the names, the band, the date and the disclaimer. The names can be left
  off, so the card shows the band only.
- **"Your prior decides when the evidence is thin."** It did. The prior was
  added to each type's fit, so once every fit was small (a voice past the
  lowest or highest type) it outweighed the voice: a bass sung lower read
  baritone, and tenor joined as a third name. The prior is now a factor
  (fit × e^prior): it can put first only a type whose fit is at least 85%
  of the best (e^−0.16, the widest prior gap), held by a property test
  over 10,560 inputs. A second property test walks a bass down and a
  soprano up 0–12 semitones over every cue combination: the end type stays
  first until no name is given (§6).
- **"A classifier must be able to say it does not know."** The finder names
  no type when the type it would name first fits under 0.25, or when a held
  note or the song sits more than 3 sigmas from that type's anchor (9
  semitones for the low note and the song, 12 for the top, which falsetto
  can reach). The first rule catches a voice far outside the six types;
  shift and speech alone give at most 0.235, so they never name a voice.
  The second catches cues that point to different voices, which a weighted
  average hides: a soprano's low note heard an octave low averaged to
  "baritone or tenor". A whole band heard an octave off cannot be caught
  this way, because every cue moves together; the result asks the singer
  to retake the test if the notes shown are an octave from what they sang.
- **"How accurate is it?"** Not measured. The page says so; §15 is the plan.

## 4. The five steps

1. **Speak** a short sentence: speaking pitch (median, octave slips and
   coughs dropped). Optional.
2. **Siren** up and down, tapping "¡Cambió!" where it changes: the register
   shift, counted only when heard both ways. Taps are what the singer felt:
   they are shown back and never scored. Optional.
3. **Lowest** comfortable note, held a second. Needed.
4. **Highest** comfortable note, held a second. Needed.
5. **Song**: "Cumpleaños feliz" / "Happy birthday" in the singer's own key:
   the middle of the voice. Optional.

Each step ends on its own once it has what it came for, or at its time
limit. Done, Repeat and Skip are always there. Leaving the page while
listening pauses the step and gives the microphone back. The microphone is
borrowed from the app's own practice engine (one `getUserMedia`, handlers
chained and restored), and the piano is unlocked inside the tap (iOS).

## 5. The estimate

`classify(answers, measure(steps), previous, now)` returns one of:

- `rest`: a hoarse day; nothing is measured or kept.
- `insufficient`: no held low or high note, or a band under 6 semitones.
  "We need to hear a bit more"; nothing is kept.
- `developing`: under 16, or changing. The band and the gentle plan only.
- `labelled`: two or three adjacent names and a confidence (`low` or
  `medium`).
- `unclear`: the type that would be named first fits under 0.25, or a held
  note or the song points to another voice (§3). The band, its plan and a
  range-only card; no name. Kept.
- `manual`: a type chosen by hand ("I already know my voice type"), kept as
  the singer's word, with that type's usual band.

Each type's **fit** (0–1) is how close each measured cue sits to the type's
anchor (a Gaussian of about one type's spacing), weighted. Its **score** is
the fit times a small prior factor, e^±0.08, that favours medium voices
(McKinney 1994: assume medium until shown otherwise). Names come from the
scores; whether to name at all comes from the first name's own fit and
from whether the held notes and the song agree with it.

## 6. Each rule and its evidence

Grades follow `data/voice-type-reference.v1.json`: E experimental,
O observational, P pedagogy or expert consensus, D derived here (replace by
measurement), U unverified secondary.

| Rule | Value | Evidence (grade) | Pinned by |
|---|---|---|---|
| Comfortable low and high | lowest/highest note held ≥ 1 s within 1.5 ST | McKinney ranges narrowed for untrained voices (D) | held-notes tests; VTY23/24 |
| A busy page is not a breath | no frame for ≤ 0.4 s continues the phrase; frames heard as silence end it after 0.12 s | This round's root cause (§13) | "a busy page…" test; VTY23, VTY24 |
| Song middle | median of the song, outliers beyond 9 ST dropped, ≥ 5 s and ≥ 2 ST of melody | Sulter 1996 self-chosen pitch (D for type spacing) | song test |
| Register shift | jump 2–17 ST, not an octave ±1 (the detector), heard up and down, the way down no higher than up + 1 and within 6 ST | Miller 1986/1993/2008 passaggi (P); Švec et al. 1999 jump sizes and hysteresis; Henrich et al. 2003 (O) | shift tests; VTY4–7 |
| Jump windows | 2.2 × the median frame gap, at least 60 ms | Phones draw 20–30 frames a second | "busy phone" test; VTY7 |
| Weights | low .35, centre .35, high .10, shift .15, speech .05; a centre from the band midpoint .20 | Tessitura over range (Doscher 1994; P); shift weighted down: largely sex-independent in glides (Henrich et al. 2003) | tie-break test; VTY9 |
| Speech is a tie-break | ±3 ST moves no type's fit by more than 0.03 | Speaking F0 did not separate tenor from baritone (Nam & Choi 2008; Nam & Kim 2009; O) | tie-break test |
| Prior | a factor e^±0.08 on the fit, never added: the first name keeps at least 85% of the best fit | McKinney 1994 (P); a tie-break, not evidence | tie-break property test (10,560 inputs); outward walk; VTY35 |
| No name | the first name's own fit under 0.25, or a held note or the song more than 3σ from its anchor (9 ST low and song, 12 ST top): `unclear` | D: 0.25 is just above the 0.235 that shift and speech give alone; 3σ lets a falsetto top an octave up keep its name | C2–F♯2 pin; a bass 5 ST past every cue named, 5.3 not; first-name pin; shift-and-speech pin; four octave-off pins; falsetto top kept; VTY36–39, VTY42–47 |
| Third name | when within 0.05 of the second | D | candidates tests |
| Contralto | first only with lessons; otherwise the best other type comes first, and contralto follows when it is that type's neighbour | Doscher 1994 (P) | contralto tests, high-voice pin; VTY1, VTY25 |
| One name first | lessons + shift both ways + agreeing retest ≥ 18 h later, ±2 ST | Printz et al. 2018 retest gain +1.4 ST (O) | confidence test; VTY8 |
| Gates | under 16 or changing: no name; hoarse: no test | Cooksey 1999 (P); NIDCD three-week advice | gates tests; VTY2, VTY3 |
| Never read | sex, gender, height, weight, looks, name, spectral brightness | — | reference "never read" test |

## 7. Plans

Seven plans of existing exercises (`VOICE_SETS` in `js/voice-type.js`). They
run through the goal-set runner. They are reached only from the result,
never listed with the goal or skill sets.

| Plan | Octave | For |
|---|---|---|
| `vt-low` | 0 | low voices: light, unpressed low notes |
| `vt-midlow` | 0 | low-middle voices |
| `vt-mid` | 0 | middle voices |
| `vt-midhigh` | +1 | upper-middle voices, work at the register shift |
| `vt-high` | +1 | high voices |
| `vt-developing` | 0 or +1 by band | a changing voice: gentle, no range work |
| `vt-narrative` | unchanged | a warm, deep narrative speaking voice |

The range plan is chosen by the band, safety first. No plan may reach more
than 2 ST past the comfortable top while another plan does not. Then the
fewest notes outside the band wins, then the nearest centre. The type's own
plan decides only between plans with the same notes; an `unclear` result,
with no name, gets the range plan its band fits. "Start my plan" sets
the exercises' octave and starts the set. The speaking plan leaves the
octave alone.

Finishing a voice plan earns no goal-set milestone in Tu camino. A plan
picked from a four-minute mic test is a starting point, not a goal reached.

## 8. What is kept, sent and shared

- **Kept on the device** (`vt_voice_type_v1`, newest first, five at most):
  status, names, confidence, band, centre, whether a song was sung, the
  shift as one note when heard both ways, zone, date. No audio, frames,
  speech pitch or scores. A result with too little voice is not kept; an
  `unclear` one is, with no names. A sync handover keeps the device's
  results; deleting a profile removes them.
- **Analytics** hears three counts and nothing about the result:
  `finder_open`, `finder_done` (a test finished, whatever it found) and
  `finder_share` with `how` (share, download or copy), only when something
  was actually sent. Voice plans send `set_start`/`set_complete` with set
  `voice-plan` and nothing else: the plan's id, length, step count or steps
  practised would each say which band was measured, `vt-developing` would
  say "under 16 or changing", and the track would say the speaking plan ran,
  which is offered to every result but a changing voice. While a voice
  plan's step is open, its per-step events (`practice_start`,
  `practice_recorded`, `step_done_shown`, `step_done_choice`,
  `session_save`) are not sent, because the steps' ids, timers and number
  would say which plan ran; a once-only first win or a blocked microphone
  says `voice-plan` instead of the step. The tracking-plan scan
  (`tests/node/promise-guards.test.mjs`) reads every call's props; a result
  in any of them turns it red (VTY15, VTY28, VTY40, VTY48, VF44, VF45).
- **The share card** is a PNG drawn in the page (1080×1350): brand, names
  (or none), the band on a keyboard, date, disclaimer, link. It is sent as
  a file where files can be shared, as text where only text can, and
  otherwise downloaded. A cancelled share says nothing and is not counted.
  A result from another day carries that day, never "today"; a type chosen
  by hand says "my own choice", with that type's usual range; a developing
  or unclear result shows the band only. Nothing is uploaded.

## 9. State machine

```mermaid
stateDiagram-v2
  [*] --> closed
  closed --> intro: home card / #tipo-de-voz
  closed --> result: home card with a kept result
  intro --> intro: Start without age or training (says so)
  intro --> rest: hoarse today
  intro --> manual: "I already know my type"
  intro --> step: Start
  state step {
    [*] --> ready
    ready --> listening: mic on
    listening --> done: enough heard / time up / Done
    listening --> ready: Repeat / page hidden (mic given back)
    done --> ready: Repeat
    done --> [*]: Next / Skip (last step)
  }
  step --> denied: mic refused or busy
  denied --> step: Try again
  denied --> manual: choose by hand
  step --> result: after the song
  manual --> result: pick a type
  result --> intro: Retake
  result --> closed: Start my plan (octave set, set started)
  result --> result: Share / Copy / names off
  rest --> closed
  result --> closed: Close / Escape (focus back to the card)
```

The result is one of `labelled`, `manual`, `developing`, `unclear` or
`insufficient`.
The dialog owns no global state other than `vt_voice_type_v1`. It borrows
the practice engine and gives it back on every exit (Close, Escape, page
hidden, mic lost, Start my plan). Atlas: docs/63's row, and R10 in
docs/state-machines/routines-and-path.md, which
`tests/node/state-machine-atlas.test.mjs` holds to the code.

## 10. The exercise review

All 52 exercises were reviewed against the research
(`data/exercise-evidence.v1.json`). Each has one row: its aim, an evidence
grade, the ledger and reference keys behind it, what was done to its claim,
which voices it serves, and a note.

- **Grades:** 0 moderate (controlled trials or reviews agree on a short-term
  effect in healthy voices), 24 limited (few or small studies, mixed
  results, or a related task), 28 traditional (taught by tradition or a
  teacher's method, with no good study either way).
- **Second readings.** The two rows graded moderate, the Vocal Function
  Exercises for speech and on notes, were each read again by two
  independent readers (separate agents, not human experts), from the full
  texts where they were open. All four said limited: one small
  placebo-controlled trial (35 women, by the method's developer, never
  repeated with a placebo arm), a dose study with no untreated arm, and a
  stand-in outcome (how long a sound lasts), not the speaking or singing
  voice the exercise is for. They judged risk of bias high for the speaking
  row and some for the sung one. Both rows are now limited and carry that
  `second` reading. The test refuses a grade above its second reading, and
  moderate without one.
- **The wording was read too, and failed twice.** Two more readers checked
  the two drills' text, in both languages, against the abstracts and the
  Bane 2019 full text, and failed all four. It read changes within the
  exercise group as wins over placebo (the abstracts report no test between
  groups); it called repeats per session "doses" (Bane 2019 held the dose
  constant and varied the repeats); and, the largest fault, it carried
  gains from holds as long as people could onto this app's holds, which
  stop while still easy, without saying so. The two goal cards built on
  the same studies had the same faults. The rewrite went to two fresh
  readers, who failed it again on new points: it credited both 2025 trials
  with showing that long holds matter, when only one varied how long the
  holds were (to the limit, or capped at each person's starting best) and
  the other varied whether people knew a time goal; it turned "no
  significant change" in the placebo group into "no rise"; it said every
  exercise was held to the limit, when only the long sound and the five
  notes were; and the cards turned an outcome nobody measured into a
  finding ("not in singing better"). One reader also found that the
  Cochrane review's DOI now carries a 2010 update with six trials, one in
  telemarketers, so "all in teachers" became "teachers and others who use
  their voice at work", and its ledger record now says so. All eight texts
  now say what each study measured and how, that every study is by the
  method's own team, which exercises were held to the limit, that the
  app's easier holds were not what was tested, and that a later trial by
  that team hints shorter holds may give less (Bane et al., 2025b), with a
  difference that could be chance. A third pair passed the sung drill and
  failed the rest on narrower points: the newer prevention review compared
  trained with untrained teachers after training, so "no clear change"
  became "no clear difference"; the older review's one trial in which
  training lengthened hold time had been left out; a card said a study
  "reports" no test between groups when only its summary was read; and the
  cards named airflow as a gain with no direction a reader could get right,
  and put a pitch-range result from women without singing training next to
  the singers. A fourth pair passed the speaking card, and between them
  failed the sung card (an authors' reading, "more efficient voicing",
  stated as a measurement) and the speaking drill (it mixed the Cochrane
  review's 2007 and 2010 versions). A fifth pair passed the sung card; one
  of them still failed the drill on the versions, so its citation now
  says "2007, updated 2010". In the sixth pair one reader passed the drill
  and the other found a reader could take the drill's own "target 10"
  seconds for the time goal Bane 2025a tested, which was each person's
  calculated maximum; both drills now say what that goal was and that the
  ten seconds shown are an easy reference, not that goal. A seventh pair
  read both drills: both found every sentence supported, and one failed
  them only for the label the app shows before every research text, "Why
  this helps", which promised an effect the text then qualifies. The label
  is now "Why this exercise" / "Por qué este ejercicio", and a test refuses
  a label that claims an effect (GS28). The readings record the round each
  text passed in: the cards in the fourth and fifth, the drills in the
  seventh.
- **Claims:** 33 kept, 16 softened, 3 neutralised. 21 English and 17 Spanish
  lines were softened where they claimed more than the evidence shows. For
  example, "Volume signals confidence and authority" became "Loudness is one
  of the cues listeners use to judge how sure a speaker sounds…". Three
  steps that said "male range" and one "baritone warm-ups" now speak of the
  singer's comfortable range. The lip-trill line now says its studies were
  of adults without voice training and included no singers.
- **Domains.** Each row also carries GRADE-style domains
  (`domains`): the study **designs** behind it, read from the ledger's and
  the references' own levels (a book or a theory is no study); its
  **indirectness** (direct, some, serious) with a one-line reason; and
  **risk of bias**. Bias is "not assessed" on every row with studies,
  because at least one study behind each was read as an abstract only, and
  the rule allows bias to be judged only from full texts. Of the 26 rows
  with studies, 2 are direct, 20 some and 4 serious. The test derives the
  designs from the sources, refuses a bias judged from abstracts, and
  checks each grade against its domains: moderate needs a comparison trial
  or a review and indirectness no worse than "some"; limited needs a study;
  traditional has none, or only studies of another task.
- **Voices served:** every plan uses only exercises the review says serve
  that plan's voice (tested). For example, messa di voce is kept for middle
  and high voices, not the low plan.
- **Six proposed exercises**, not yet in the catalog, each with who it is
  for and what it needs before it ships: descending [u] from above the
  shift (low and low-middle), octave slides (upper-middle and high),
  tube-in-water phonation (all ranges), resonant-voice speech and
  conversation training (narrative and speech), and band-limited songs for
  a changing voice.
- **Gaps:** pitched exercises move only by whole octaves, so a contralto,
  baritone or tenor often lands between two placements (semitone
  transposition would fix it). No exercise starts from the measured shift.
  The developing voice has no song list.

Apart from the two Vocal Function drills, the softened lines name no
studies. The repository's evidence gate requires a second reader's reading
before any (Name, Year) appears in the app; the Vocal Function texts have
theirs, the others do not yet, so their sources are in the review's `refs`
instead. The gate now reads a year with a letter ("2025a") as its own
paper, and a letter the ledger has no record of is refused, not skipped
(GS26).

## 11. Tests and planted defects

- `tests/node/voice-type.test.mjs` (42): measurement on synthetic singers,
  busy-page and breath cases, shift both ways at 20–60 frames a second,
  each typical singer's names, sex-independence, gates, the contralto rule,
  plans inside the band and safety first, the changing voice's octave, the
  keyboard, storage, two singers through the real pitch detector, the
  outward walk (a property test over every cue combination, 0–12 ST in
  quarter steps), the prior's tie-break bound over a grid, the threshold
  pair, the first-name pin, four octave-off pins and the high-voice pin.
- `tests/node/voice-type-reference.test.mjs` (5): module and reference
  agree (anchors, weights, prior, the 0.25 threshold), the plans' note
  spans match the exercises, every source cited is listed, the "never read"
  inputs.
- `tests/node/voice-type-sets.test.mjs` (6): plans resolve in both
  languages, are never listed, run in order, earn no milestone, and send
  the same events for every plan, with no track.
- `tests/node/voice-share.test.mjs` (5): one share at a time, a sheet open
  elsewhere is "busy" and downloads nothing, a closed sheet is "cancelled",
  a download waits for the card being drawn, and an image `toBlob` never
  hands back is encoded at once after 1.5 s.
- `tests/node/exercise-evidence.test.mjs` (10; the gate's rules come from
  `tests/node/evidence-gate.mjs`, shared with the ledger test): one row per exercise, softened lines gone in both
  languages, no gendered range, plans use only exercises reviewed for their
  voice, changed lines marked, the domains rule, no grade above its second
  reading, the plans pass the goal sets' evidence gate, and the label
  before a drill's research text promises no effect.
- `tests/node/test-imports.test.mjs` (2): no test file imports another
  (Playwright refuses it), with controls for each import form.
- `tests/node/sync-handover.test.mjs`: a sync handover keeps the device's
  results; deleting a profile removes them.
- `tests/voice-finder.spec.js` (29): every button of the dialog, both
  languages, 320/390 px phones, a refused or slow mic, page hidden while
  listening or after a step, deep link, another profile, the mic primer,
  the three share paths, a double tap, the names toggle, a stalled
  `toBlob`, a refused copy, a past date (the honest box in the past
  tense too), a type chosen by hand, a kept and a fresh unclear result, a
  medium result, a voice plan's silent steps against a goal set's counted
  ones, the analytics props in every flow, the share image's pixels and the
  reading order at 320, 390 and 1280 px.
- Mutants: `voicetype` (50: VTY1–VTY50, Node), `voicefinder` (47:
  VF1–VF47, browser) and `sets` (GS1–GS28, Node; GS17, GS20 and
  GS26–GS28 cover this round's evidence wording, import rule and label),
  each killed locally. In this round VTY1–VTY50 ran after the last
  edit; VF24, VF31, VF32 and VF36–VF46 ran on the final finder code; the
  other VF mutants were last run in the previous round, on code these edits
  did not touch. VF25 survived once: the finder
  and `js/voice-share.js` both guarded a double tap, so removing either
  changed nothing. The finder's copy went; the module's guard has its own
  Node test.

## 12. Trade-offs

- Two names, not one: more honest, less satisfying to share.
- About four minutes, not one: a range quiz would be faster and wrong more
  often.
- No name below a fit of 0.25. A real voice far outside the six types (a
  very low bass, a very high soprano, about 5 ST past every cue of the
  nearest type) gets "No type fits clearly" rather than the nearest name.
  The threshold is derived (D), not fitted; the validation study (§15)
  will show how often it fires.
- No name when one note sits 9 ST (12 at the top) from the named type's.
  This catches a note heard an octave away, and it also turns away a real
  voice with one far note, such as a chest-voice floor 10 ST under a
  mezzo's. A top an octave over the anchor keeps its name, so a top note
  heard an octave high is not caught. Neither is a whole band an octave
  off: the copy asks the singer to check the notes.
- The prior is multiplied in. Where two types fit about equally, medium
  voices still win slightly; where the evidence is thin, the prior no
  longer decides.
- Plans move by whole octaves only: between-voices land on the nearer plan.
- Weights and type spacings are derived here (grade D), not fitted to a
  labelled data set: there is none for untrained phone recordings.
- No study names in the app until a second reader reads them.
- Analytics counts opens, finished tests and shares, and cannot tell which
  result, plan or kind of result any of them had, by design. A drop-off by
  step cannot be seen either, in the finder or inside a voice plan, whose
  steps send nothing.
- The three new events need the worker deployed before the client: until
  then the live worker drops them as unknown. Nothing breaks; they are
  simply not counted.
- The home card shows on the first visit too. It is one line under the
  daily card, but it is one more thing on the first screen.
- The result lives on one device. It is not synced, because it was not part
  of the sync schema review.
- No Open Graph image for the shared link yet; the card itself is the image.

## 13. Round record: root causes, shared-path regressions, source drift

- **Held notes split on a busy page.** Root cause: the phrase gap was fixed
  at 0.12 s, so a page that drew no frame for 150–270 ms (headless Chromium
  on four shared cores; a busy phone) cut a 1.5 s hold into two short ones,
  and the under-16 run read "insufficient" in 2 of 8 runs under load. Fix: a gap
  with no frames at all, up to 0.4 s, continues the phrase. Frames heard as
  silence still end it after 0.12 s. Planted both ways (VTY23, VTY24).
- **Register shift heard one way at 25 fps.** Root cause: fixed 60 ms jump
  windows held one frame at 20–30 fps. Fix: windows of 2.2 × the median
  frame gap (VTY7).
- **Focus.** The focus trap skips `tabindex=-1`, so the heading was not
  focused on open, and re-rendering the home card dropped the element focus
  returns to. Fix: focus the heading after the trap; keep the card's button
  element (VF1).
- **Shared path: `dataset.plan`.** The billing scanner reads `data-plan` as
  a price plan. The plan buttons use `data-set-id`.
- **Shared path: the set runner.** Voice plans enter `resolve` through a
  separate branch. The skill-set tests' source needles are kept verbatim.
  Their milestones and analytics have their own rules (VTY15–17).
- **Shared path: the evidence gates.** New (Name, Year) citations in the
  app failed the ledger and readings gates. They were removed from in-app
  copy, not added to the gate (§10).
- **Source drift simulated:** each `cut()` in the Node tests asserts its
  needle still exists. Every mutant anchor is checked unique by
  `tests/node/mutant-anchors.test.mjs`.

**Review round (2026-12-01, 26 confirmed findings).** The root causes, each
now pinned:

- **`toBlob` never called back.** Chromium encodes it in idle time; a page
  that is never idle (a busy headless run, a busy phone) waited for ever,
  so Share never came back after the names toggle. The image is encoded at
  once with `toDataURL` after 1.5 s (VTY34, a Node test and a browser test
  with a `toBlob` that never answers).
- **A double tap downloaded the image under the open sheet.** A refusal
  because a sheet was open (`InvalidStateError`) was read as "cannot share
  here". It is now "busy" (VTY32), and one guard keeps a second tap from the
  sheet (VTY41, VF25).
- **A sync handover erased the results.** `clearProfileData` listed the
  voice-type key with the practice keys (VTY29). Deleting a profile still
  removes it.
- **The plan octave of a changing voice** followed its middle, not its
  comfortable top (VTY26, VTY27). **Contralto stepped behind a weaker
  mezzo** when tenor was the near second (VTY25).
- **The microphone:** Start pressed again while it opened read as refused
  (a start token now drops stale answers); the last exercise's hold log
  and recording callbacks ran while the finder sang (they are borrowed and
  given back); the mic primer opened under the dialog. **Words:** a result
  from another day was shared as today's; a type chosen by hand was shared
  as measured; study names reached the plans before a second reading
  (VTY30). Each has a browser test and a VF mutant.

**Audit round (2026-12-07).** What a lead scientist would ask for:

- **The prior decided thin evidence.** Root cause: an additive prior on a
  weighted sum of Gaussians. Six semitones past the bass on every cue the
  bass fits 0.154 and the baritone 0.016; with the priors added they score
  0.074 and 0.096, so baritone came first from 5.75 ST and tenor joined as
  a third name from 6.5 ST. Found by a property
  test written for the audit, not by a user. The prior is now a factor
  (VTY35). The test's definition of "outward" moves only the cues on which
  the type holds the end of the ladder: a soprano's shift sits lowest of
  the women's (Miller), so a higher shift is not "more soprano".
- **No way to abstain.** Every input got a name, including a C2–F♯2 band
  that is most likely an octave error. `unclear` below a fit of 0.25
  (VTY36–39, VF30–31).
- **Shared path: the tracking-plan scan.** `setEvent()` built the set
  events' props in a helper, which the scan cannot read (it checks object
  literals at each call). Each branch now sends a literal. The three new
  events are in the client's wire filter, the worker's event list and the
  plan, which `tests/node/promise-guards.test.mjs` holds in step.
- **A test that measured the wrong thing.** "Speech moves no score by more
  than 0.03" broke when the prior was multiplied in, because scores now
  carry the prior's factor. The rule is about speech's weight in the
  evidence, so it is now stated on the fit.
- **An equivalent mutant.** VF25 survived: two guards did one job. One
  went (§11).
- **CI flake, not this change.** On 76bf17d the `mutation (checkout)` job's
  unmutated run failed once on a checkout-link-owner test (a 401 after the
  return). It passed 33/33 locally and on the one re-run; this PR does not
  touch that path.
- **Source drift simulated:** every new planted control asserts its needle
  first (the prior line, the threshold, the share guard, the set events),
  and `tests/node/mutant-anchors.test.mjs` checks VTY35–41 and VF30–35.

**Second review round (2026-12-07, 22 findings checked by adversarial
readers).** Root causes, each now pinned:

- **A high voice read "tenor or contralto".** Two rules met: an untrained
  contralto-first voice stepped back behind contralto's better neighbour,
  and for a high voice that neighbour was tenor, 0.003 ahead of mezzo; and
  the abstention read the best fit of any type, not the fit of the type
  named. Now the best other type comes first and the threshold reads the
  first name's own fit (VTY25, VTY43; the high-voice and first-name pins).
- **One note an octave off named a far type.** A weighted average hides
  cues that disagree: a soprano's low note heard an octave low read
  "baritone or tenor", and a C2–F♯2 band with a song at F3 read "baritone
  or bass". Now no name when a held note or the song is over 3σ from the
  named type's anchor (VTY42, VTY44–47; four octave-off pins and the
  falsetto control).
- **A property test lost its teeth.** With the earlier abstention, the
  outward walk could no longer tell an added prior from a multiplied one:
  no name is given before the added prior flips. Its control now removes
  the abstention, which shows the abstention is load-bearing (with every
  voice named, a soprano with her shift reads mezzo from 10.5 ST, because
  the mezzo's prior outweighs one semitone of shift). The prior itself is
  now held by the tie-break bound (VTY35).
- **The share image threw on a fresh result with no name.** `shareCard`
  joined the names of a result that had none. A kept result has an empty
  list (the sanitizer makes one), a fresh one has none, which is why the
  test on a kept result passed. The error also left focus on the page, not
  the heading. Fixed in `namesText`; focus now goes to the heading before
  the image is drawn, and the last card is dropped before a new one is made
  (VF38; a fresh-unclear browser test with a page-error check).
- **Words:** a result from another day said "Hoy/Today" in its honest box,
  and a result with no name did not say which day (VF39, VF40); "you'll
  practise in your measured range" while a plan may reach a note above it
  (now "your plan is chosen from your range", with the warning below it);
  "range" was said to decide when all five cues do; the share lead said
  "the names" on a range-only image (VF42); the shared sentence lacked
  "accuracy not measured" (VF43); a medium result said the names cannot be
  told apart (VF41); the app pointed to a project guide it does not link
  (now "tradition, not a study").
- **Two analytics leaks.** A voice plan's per-step events carried each
  step's exercise, which says which plan ran; and the voice plans' track
  said the speaking plan ran, so "not a changing voice" (VF44, VF45, VTY48).
- **Evidence:** both moderate rows were read again and are limited (§10;
  VTY49).
- **Evidence wording that its readers failed, twice.** Root cause: the
  first softening changed one phrase ("a few small studies") and was read
  for that phrase, not sentence by sentence against the sources, so faults
  that were already there survived it. The second fault came in the
  rewrite: the two 2025 trials were cited from their ledger one-liners, not
  their methods, and both were given the variable only one of them tested. The
  readers who caught it had read both full texts. The rule this leaves: a
  sentence that names what a trial varied is checked against its methods,
  not its record's summary. VTY50 now plants the loss of the "holds were
  not what was tested" sentence; GS17 was re-anchored.
- **Shared path: what counts as a controlled trial.** Naming Bane 2025b
  on the goal cards made GS17 survive: the gate counted it as a randomised
  trial, so "small controlled trials" passed with Stemple 1994 and it. But
  it compares two versions of the exercises with no untreated group, so it
  cannot show the exercises work. The ledger now has a level for that,
  "version-comparison" (both 2025 trials), which counts as randomised and
  never as a control; a pinned case and GS17 hold it.
- **Shared path: the research label.** The label before every drill's
  research text said "Why this helps". It sat over texts that now say the
  evidence is weak or about another protocol, so it promised what they
  qualify. It is now "Why this exercise" for all 52 drills (GS28).
- **Shared path: the research note's layout.** The Vocal Function texts
  are now about 220 words, twice the next longest, so the note keeps the
  text's blank lines as paragraph breaks (`white-space: pre-line`); no
  other research text has a line break, so none changes.
- **Shared path: CI's browser jobs.** Playwright's chromium project has no
  testMatch, so it collects the Node tests too, and it refuses a collected
  file that imports another. `exercise-evidence.test.mjs` imported the
  gate's rules from `evidence-ledger.test.mjs`, so all four browser jobs
  failed before one browser test ran, while every Node run passed. The
  rules now live in `tests/node/evidence-gate.mjs`, and
  `tests/node/test-imports.test.mjs` refuses any test file that imports
  another, with its own controls (GS27).
- **Shared path: the evidence gate's years.** Citing the two 2025 papers
  by one author needs "2025a" and "2025b". The gate's year pattern ended
  at four digits, so "(Bane et al., 2025c)" would have been skipped, not
  refused. It now reads the letter (GS26, and a pinned no-record case).
- **Aesthetic passes on the result screen.** The honest box was one dense
  paragraph; it is now two (what the names are; that the plan follows the
  measured range). A plan over an octave above the band said only "skip
  what is too high"; it now says the mic may have heard a note an octave
  low and to repeat the test (VF46).
- **Shared path: the evidence gate.** "This plan has not been tested in a
  study" was refused as speaking for all research: it is a claim about
  every study. The source line now says what it is: "tradition, not a
  study".
- **Shared path: complexity.** Two `app.js` functions over 15 were edited
  for the analytics fix; the bookkeeping moved into small helpers, so the
  legacy baseline lost an entry.
- **Source drift caught:** `tests/node/mutant-anchors.test.mjs` found six
  mutants (VF24, VF31, PV1, PV2, VTY15, VTY28) whose text the edits had
  moved, before any mutant run.

### Merge round (merge group 2, 2026-12-07)

- **Shared path: the state-machine atlas (#66).** Its test holds every
  `vt_*` key in client code to an owner. `vt_voice_type_v1` had none, and
  the storage listener's pattern `/vt_voice_type_v1|vt_profiles_v1/` was
  one it cannot expand. The finder now owns R10 in
  `docs/state-machines/routines-and-path.md` (the dialog and the kept
  results, two diagrams, its inventory entry and floor), not a
  keysNotOwned line: the results carry a cross-day rule and a cross-tab
  listener, which is what the atlas exists to show. The pattern is
  `/vt_(?:voice_type|profiles)_v1/`. A first rewrite as
  `(?:vt_voice_type_v1|vt_profiles_v1)` was still refused: the reader
  starts matching at `vt_`.
- **Root cause of a gap the rewrite exposed:** only the profile half of
  that listener had a test. Dropping the result half left every test
  green. The finder spec now keeps a result as another tab would and
  expects the card to name it; VF47 drops that half and turns it red.
- **Shared path: the sync test helper.** #66 added licence and billing
  modules to `tests/node/sync-env.mjs` and this branch added planted
  sources. Joined, `createBrowser` would have reached complexity 16; the
  choice of modules is `loads(name, opts)`.
- **Shared path: asset stamps.** Both branches stamped `styles.css` and
  `app.js` 20261207b for different content. `--bump` run before the merge
  commit cannot see the other side's manifests and chose 20261207b again;
  run after it, it chose free stamps.
- **The worker this merges against.** The live worker predates the three
  finder events and drops each as unknown_event; the rest of a batch is
  kept and the client never retries. Finder use is not counted until the
  redeploy; nothing else changes.

## 14. Open gates

- **Accuracy is not measured.** §15 is the plan, with its targets; until it
  runs, the page says so.
- **Comprehension** has not been checked with people (§16).
- **Screen readers:** the reading order is tested in Chromium at three
  widths; VoiceOver on an iPhone and TalkBack on Android have not been run.
- **Risk of bias** is "not assessed" on every row with studies; it needs
  the full texts.
- **The second readings were by agents**, not a human expert. A voice
  scientist's reading of the two Vocal Function Exercises rows would
  replace them.
- Real phones not run in this round (Playwright Chromium with a synthetic
  singer through the real detector). The detector's own benchmark has no
  data above 640 Hz and no untrained voices.
- The `voicetype` mutant rate in CI comes from one hosted contracts run
  (1.23 s a mutant on 2026-12-07, set at 1.3 in
  `tests/node/mutation-matrix.test.mjs`). Other sets take the slower of two
  runs; a second run should confirm it.
- Not deployed: deployment waits for the Cloudflare account question. The
  worker must be deployed before the client for the three finder events
  to be counted.

## 15. Validation plan (written before any data)

The question: how often does the finder's answer agree with voice teachers
placing the same voice, and for whom does it do worse?

- **People.** At least 100 adults (16 and over) who are not hoarse and whose
  voice is not changing, recruited from choirs, voice studios and the
  public so that basses and contraltos (rare) reach at least 10 each. Each
  gives consent for the finder's measurements (notes, never audio) to be
  kept for the study. Reported, for the analysis only and never read by
  the app: sex as the person states it, age band (16–24, 25–44, 45+),
  language (es, en), device (phone, laptop), and training (none, choir,
  lessons).
- **Reference.** Two voice teachers place each voice independently, blind
  to the finder and to each other, with their own vocalises and a song,
  and give one type each. Agreement between them is reported (Cohen's κ).
  The primary analysis uses the voices both teachers place the same way.
- **Index test.** The finder as shipped, on the person's own device, once,
  and again on another day at least 18 hours later.
- **Primary outcome.** Top-2 coverage: the teachers' type is among the
  finder's names. Target, written now: at least 80%, with the lower end of
  the Wilson 95% interval at 70% or more. With 100 voices the interval is
  about ±8 points.
- **Secondary outcomes.** The 6×6 confusion matrix plus an "unclear"
  column; far-side errors (the first name two or more steps from the
  teachers' type on the same ladder): at most 5%; "unclear": at most 10%;
  the first name the same on both days: at least 70%; the measured band
  within 2 semitones of the teachers' comfortable range at both ends: at
  least 80%; how often the teachers' type is the third name.
- **Subgroups.** Coverage with Wilson intervals by sex, age band,
  language, device and training. A subgroup with 20 or more people whose
  lower bound falls under 60% is named on the result page until fixed.
- **No tuning on the test set.** The weights are not refitted on these
  voices. If refitting is wanted, a 50/50 split is fixed before the data
  arrive: refit on one half, report on the other.
- **Reported as** the confusion matrix as a heat map, a forest plot of
  coverage by subgroup with its intervals, and measured against judged
  ranges as a scatter. Every number is reported, met or missed.
- **Decision.** Targets met: the page may say how often it agreed (after
  the evidence gate's second reading). Missed: the page says so, and the
  weakest cue is revisited.

This section is the pre-registration; the git history dates it.

## 16. Comprehension and reading order

- **Reading order (tested).** At 320, 390 and 1280 px the result and the
  intro are read (DOM order) in the order they sit on screen: each next
  block is on a lower row, or to the right on the same row. Planted: the
  action rows drawn right to left (VF35).
- **Comprehension (open gate).** Five people on their own phones: at least
  two in Spanish and two in English, two without voice training, one who
  uses a screen reader. Each runs the finder once, then answers without
  hints: (1) What did it say about your voice? (2) Is that a diagnosis?
  (3) How sure is it? (4) What would you do next? (5) What would "No type
  fits clearly" mean? Pass: at least four of five answer (2) and (3) as an
  estimate whose accuracy is not measured; at least four name their range
  or plan in (1) or (4); none thinks the type is fixed or medical. Every
  miss is a copy change and a new check.
