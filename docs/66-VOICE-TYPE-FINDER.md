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
| A stall inside a held note | no frame for up to 1 s between two pieces of one note (within its 1.5 ST) keeps the note whole; only the time heard counts towards its second; a held note a stall left unmeasured says the device paused, with Repeat first | Nightly ledger §30: a 0.45–0.6 s stall split a 1.5 s note on CI; a stall shows no stop, a breath does (D) | "held notes: a stall…" tests; VTY140–146; "a phone that stalls…" browser tests; VF82–84 |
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
- **The teacher question** (§17) is the one exception, and only when the
  person presses Send under a result the test has just measured:
  `finder_label` carries the type they name, who gave it (`teacher` or
  `self`), whether they named it before seeing the result, the take's five
  notes (lowest, highest, song centre when a song was sung, speaking pitch,
  register shift) rounded to half a semitone, and two durations (Start to
  Send, question to Send). It goes through the same consent, switch and
  privacy signal as every other count, never under 16, never for someone
  who gave no age or whose voice is changing, and never from a browser
  nobody sits at. The worker keeps one label per browser id for 180 days;
  forget deletes it. No audio, no result screen, no names. The page asks
  the worker for its anchors with a GET that carries no id, cookie or
  query (VF48 to VF62).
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

- `tests/node/voice-type.test.mjs` (56): measurement on synthetic singers,
  busy-page and breath cases, stalls inside a held note (bridged up to a
  second, only the time heard counted), shift both ways at 20–60 frames a second,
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

### Calibration round (learning from people a teacher placed, 2026-12-07)

- **Root cause of the first design's cost.** The first draft worked the
  anchors out on the public GET by reading `events`. Any visitor could
  then make the database read every label, as often as they liked. The
  labels now live in their own table, the anchors in one row, and the GET
  reads that row (VTY65; the test counts statements and checks the query
  plan for a scan).
- **Shared-path regression caught by another guard: the GET wrote.** The
  second draft still worked the anchors out on the GET when they were due,
  and stored them. `tests/node/worker-routes.test.mjs` holds every route
  the site calls to writing nothing for an anonymous GET, because the
  scheduled probe asks each one and must not spend the write budget; it
  went red. The working-out moved to the ingest's POST
  (`refreshCalibration`), with a once-a-minute look from label-less
  batches so the last label of a quiet spell is not stranded. VTY87 plants
  the GET-side write again; VTY84 to VTY86 and VTY88 the new path's
  defects.
- **Root cause of three survivors (VF49, VF50, VF54).** Each took away one
  of two guards that back each other up: a hand pick is both not fresh and
  not a measured status; a changing voice is both `developing` and under
  16 or flagged; a reopened result is both not fresh and without the
  answers `close()` forgets. Each single mutant is equivalent. They are now
  paired (`also` edits), and VF62 adds the adult whose voice is changing,
  with its own test. Mutation testing's literature treats such survivors
  as a sign of redundant code; here the redundancy is kept on purpose,
  because the guards protect children's data, and the pairs prove the tests
  see the defect once both are gone.
- **Root cause of a flaky test.** Under four workers the synthetic siren's
  shift was sometimes not heard both ways, so the result named no break,
  and the test's expected value read `shift.estimate` directly
  (`Math.round(null)` is 0). It now takes the break the result states
  (`shiftNote`) and expects none when there is none. Three repeats at four
  workers were run to find it; the clean control is run twice after the
  mutants.
- **Shared paths.** `events.js` (the beacon now also calls
  `recordVoiceLabels`, which never throws: VTY64), `handleForget` (deletes
  the label in the same batch, VTY73), the daily sweep (`voice_labels` is
  its fourteenth table once rebased on merge group 3; `housekeeping-edges`
  counts its deletes), `analytics.js` `WIRE_NAMES`, the tracking-plan scan
  (`finder_label`'s ten props and the two new ways off the device), the
  atlas (R10's third and fourth diagrams, WA6 and WA11), and the schema
  (version 11, one past merge group 3's complaints tables).
- **Shared-path regression found on the rebase: the sweep's query budget.**
  Group 3 added tables to the daily sweep, and this round adds
  `voice_labels`. Each chunk was one query, so fourteen backlogged tables
  cost 43 of D1's 50 queries an invocation from the cron and 45 from the
  admin's route: two more tables and the admin's sweep would fail. D1
  counts a `db.batch()` as one query whatever it holds (Cloudflare D1
  limits, "Batch limits"), so a table now runs its first chunk alone and,
  when that one is full, the other two in one batch: 29 and 31, room for
  nine more tables. The test asserts the exact count and that no batch
  passes fifty statements; HK29 puts one query a chunk back, HK30 makes a
  batch end only on an empty chunk, and DA18 and HK15 are re-planted on the
  new code. HK16 and HK26 named query counts that no longer apply; their
  names now say what kills them (the rows D1 may write in a day).
- **Shared-path regression found on the rebase: CI's mutation budget.**
  With VTY51 to VTY88 and merge group 3's own additions, the contracts
  job's light Node sets were estimated at 12.7 of its 25 minutes, over the
  half `tests/node/mutation-matrix.test.mjs` allows. `voicetype` now runs
  as its own `node-mutation` entry, as `lessons` does (10.8 left in the
  contracts step); the cost is one more short job, run in parallel.
  The first push of that move turned CI red: four lint mutants (L64, L65,
  L67, L76) were anchored on the two lines it changed, and the local
  re-run had been chosen by which tests name `quality.yml`, which misses
  the ones that reach it through `qa/mutate.mjs`. They are re-anchored,
  L79 plants voicetype's removal from the matrix, and the whole core suite
  now runs after a CI file changes.
- **Red-team passes.** Malformed labels: a table of each refusal reason
  and its edges. State: a language switch redrew the result and dropped the
  type chosen so far (the select is now kept as it changes: VF63); the line
  saying what was missing stayed after both answers were chosen (it now
  goes: VF64). Accessibility: a labelled select and group, the error tied
  to both by `aria-describedby`, the thanks focused and a status, the
  hidden field out of the tab order and the accessibility tree, every
  control at least 44 px, the type list included (37 px without its
  floor: VF65). Numerical: stored weights,
  the median's breakdown, the trust bound. Integration: the route probe,
  the atlas, the tracking plan, the sweep and forget.
- **Aesthetic passes.** The question at 320, 390 and 1280 px, unanswered,
  with its error, with focus on a choice, and thanked: nothing scrolls
  sideways, it reads after the share box and before "more", and its box
  matches the plan and share boxes. "Es mi propia idea" read oddly; it is
  "Lo decidí yo", the privacy page's own words. The app has one (dark)
  theme, so no light-theme pass applies.
- **Simulated source drift.** The worker's literature anchors, order and
  trust region are copies of the client's; the calibration test fails when
  either side changes alone. A client older than the worker ignores the
  route; a worker older than the client 404s it and the page keeps the
  literature (tested). A body of another version is refused (VTY80).

### Rough-recordings round (degraded replay, room check, famous singers, 2026-12-14)

- **Root cause: the replay was kinder to noise than the page, then harsher.**
  The replay gave every frame with a pitch 0.7 confidence; the page takes
  the detector's clarity. In noise the detector names pitches in hiss at a
  clarity under the finder's 0.6, so the first degraded run counted frames
  the page drops (§20). Fixed in the harness (`framesOf`), held by VTR1.
- **Root cause: hum 20 dB under the voice moves the lowest note about an
  octave down.** A soft note and the hum share a long common period, which
  the detector reads as the note (about 61–65 Hz). Raising the floor to
  63 Hz was tried and put back (the misread sits above it). Not fixed; the
  agreement rule turns most of it into "unclear" (§20).
- **Shared-path regressions checked.** The frames gained a level (`rms`);
  every reader of the frames ignores unknown fields, and the tracking plan's
  props test holds `finder_done` to what it sent before, so the level never
  leaves the device. `sanitize` keeps one more key (`noisy`), and the stored
  result's test lists every kept key. The teacher question's guard gained a
  condition (VF70), so the calibration never learns a noisy room. The pitch
  benchmark's `shippedDetector` gained `clarity()`, which nothing in the
  benchmark's own numbers reads.
- **Red-team passes (five).** (1) The research critic's corrections: the
  harness header misread Android's CDD (rewritten), a spectral tuning
  estimate was unreliable under operatic vibrato (dropped from the
  manifest), Kirkby Lunn's public-domain basis rests on an unconfirmed first
  issue (stated), the repertoire confounds the famous-singer order (stated in
  §21). (2) The threshold was read off the data it is reported on: two more
  noise draws and a split by singers added (§20). (3) `NOISY_DB`'s comment
  said no take without added noise read under 20 dB; the hard room and
  automatic gain put 7 takes under 15 (comment corrected). (4) A too-short
  take heard over noise was told to "take this as a first estimate" when it
  has none (its own line now, VF76). (5) Redo, skip and a kept result from
  before this round: a redo starts the step's frames again, a skipped step
  has no room, and an old result reads as not noisy (tested).
- **Aesthetic passes (four).** The step over a fan at 320 and 390 px (Redo
  primary and focused, Next one press away), the result's caution at 320,
  390 and 1280 px (a callout in the meter's "careful" colour between the
  keyboard and the facts), the too-short screen with its own line, and the
  English copy at 320 px. Nothing scrolls sideways. One (dark) theme, so no
  light-theme pass applies.
- **Simulated source drift.** Every replayed file is pinned by SHA-256
  (VocalSet's 381, the 14 famous recordings); a changed file fails the fetch,
  not the numbers. Every line of the finder exists in both languages
  (`tests/node/voice-room-copy.test.mjs`; `tx` would otherwise show a lost
  English line in Spanish, VTY108). The 15 dB threshold lives in one constant that
  the page and the harness share (`VT.NOISY_DB`).

### Slow-phone round (a stall inside a held note, 2026-12-25)

Asked by Pablo on 2026-12-25 ("go ahead with your recommendations re slow
phone"), from the open item in the nightly ledger §30. Branch
`claude/project-thread-dvygs2`, from main `31c59541`.

- **Behaviour before.** A phone that drew no frame for more than 0.4 s
  (`MAX_DROP`) in the middle of a held note ended the phrase there. A 1.5 s
  note with a 0.45 s stall in its middle left two pieces of about 0.5 s, and
  the step said "No oímos una nota sostenida un segundo. Repite y quédate
  quieto en la nota.": the singer, who held the note, was told to hold it
  better and asked to sing it again (main 9b9c85e, run 50426688260,
  reproduced 3 of 3 at 450 and 600 ms).
- **Routes compared.** (1) Raise `MAX_DROP` to about a second. An expert in
  measurement would reject it: it counts time nobody heard as voice, in
  every step (a 0.4 s piece, a 0.9 s stall and a 0.1 s piece read as a
  1.4 s hold), and it moves the speaking pitch, the song and the siren,
  which a stall does not trouble. (2) Keep the rule and change only the
  line. Honest, but the slow phone's singer still sings every stalled note
  again. (3) Chosen: carry a held note across a stall of up to 1 s
  (`MAX_BRIDGE`) when the frames on both sides are the same note (the
  hold's 1.5 ST), and count only the time heard towards its second
  (`heardSeconds`). Phrases, the voice's seconds, the song and the siren
  are unchanged. A stall that still leaves the note unmeasured says the
  device paused (`heldStalled`) and puts Repeat first.
- **What the best expert would object to, and the answer.** "Two pieces of
  one note either side of a stall may be two attempts." Only a gap with no
  frame at all is bridged; a frame heard as silence or breath still ends the
  note (VTY143), the note may not change across it (VTY144), the gap is at
  most the second the note needs (VTY142), and the second is counted from
  what was heard (VTY141). Two pieces on one note heard for a second in all
  are still evidence the singer holds that note. "The bound is a guess."
  It is: no study measures phone stalls during singing. A second is the
  length the step asks for; past it more of the note would be unknown than
  heard. CI's stalls were 0.45–0.6 s.
- **Trade-offs.** A held note now reads where a singer stopped and started
  again on the same note within a stall of up to a second, without the page
  seeing the stop. The bound makes a 1.1 s stall ask for the note again
  where a 0.9 s one does not. A gap just over 0.4 s adds nothing to the
  second where one just under it counts whole (the busy-page rule kept as
  it was, so no measured note on main moves). Repeat now comes first after
  any held note that measured nothing, the step with nothing sung included,
  because its line asks for the note again.
- **Shared paths.** `voicedTrack` gained a `drop` field; `voicedSeconds`,
  the siren's windows (`jumpWindow`, `joined`) and the song read only `p`,
  so their results are unchanged (the replay and degraded tests, whose
  frames have no stalls, pass unchanged). The melody lesson's slow-device
  verdict (#151) and the pitch check's sparse notes (#154, #155) handle
  their own stalls; the practice engine's held-note grace is 0.9 s of wall
  time for coaching, not a measurement. The siren still loses a jump that
  falls inside a stall, and its line says that is normal; the speaking and
  song steps only lose the stall's own time.
- **Red-team passes (five).** (1) Malformed input: frames with no time, a
  stall before the first voiced frame, a stall in the quiet before the note
  (no stall of the voice, tested). (2) Races: Repeat after a stalled take
  starts the step's frames again (`beginListening`, read, not a new test),
  so the next take's line is its own; a step that runs out its 15 s after a
  stall still says the device paused (the browser test's high step). (3)
  Access: the line is the step's status and its live region, and focus
  lands on Repeat, the button the line asks for (tested). (4) Numbers: the
  heard time is checked against hand-made frame times (1.35 s of 1.95 s
  spanned; 0.75 s heard under a 1.35 s span is no note), and the bound is
  tested on both sides (0.95 s bridged, 1.2 s not). (5) Integration: the
  bundles carry the new module (`npm run assets:bump`); the line exists in
  both languages and names the device in each (VTY146).
- **Aesthetic passes (four).** The step after a stall at 320 and 390 px and
  at 1280 px: the line wraps in the status block, Repeat is primary and
  focused, Next one press away; English at 320 px. One theme.
- **Simulated source drift.** A frame list kept from before this round has
  no `drop` field; the track works it out from the frames' times, so
  nothing stored changes. `heldNotes` gained `sec` beside `t0` and `t1`;
  its only reader in the page is `heldExtreme`, which reads `m`.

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
- **The learned anchors (§17) wait for the same redeploy.** Until then the
  live worker drops `finder_label` as an unknown event, answers the
  calibration route with 404, and every page scores with the literature's
  anchors; `qa/worker-routes.mjs` lists the route as missing.
- **Who answers the teacher question is not a random sample** (§17,
  objection 4): the anchors describe the people who answer. Nothing yet
  measures how they differ from those who do not.
- **A patient attacker with many address blocks** can still move an
  anchor, up to the three-semitone trust region (§17, objection 2).
  Nothing alerts on it yet; a daily look at `label_*` in the ingest tally
  is the manual check.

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
  voices. The learned anchors (§17) are frozen for the study: the served
  body at its start (its `computedAt`) is saved with the protocol and is
  the one the study scores with, and the participants are not shown the
  teacher question, so that their teachers' types (the reference) never
  feed the index test. The study build needs a switch that loads that
  saved body; it is not built yet. If refitting is wanted, a 50/50 split is fixed before the data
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

## 17. Learning from people a teacher placed

**What it does.** Under a result the test has just measured, an adult
whose voice is not changing, and whose statistics leave the device, is
asked: "If a teacher or choir director told you your voice type, which is
it?" They choose a type and who said it (a teacher or choir director, or
themselves) and press Send. The label goes with the take's notes to the
worker. The worker keeps it only if it passes every gate below, and from
the labels it keeps it moves the finder's anchors (the lowest note,
highest note, song centre, speaking pitch and register shift it expects of
each type) toward what the finder measures in people who know their type.
Every page asks the worker once for the current anchors and scores with
them, or with the literature's when the worker cannot say. A new label can
reach the anchors in about twelve minutes. Nothing here tunes a person's
own result: it tunes the scale every result is read against.

**Why anchors, and not a model.** The finder scores five cues against six
anchors each. With few labels a robust location per cue and type is the
estimator with the least variance that can still be read and argued with;
refitting cue weights, or a classifier, needs many labels per type and a
held-out set (§15). Anchors also keep the literature's meaning: a moved
anchor says "people placed as baritones sing their lowest note half a
semitone higher here than the books say", which a teacher can check.

### Gates, in the order a label meets them

| Gate | What it stops | Planted defect |
| --- | --- | --- |
| Only after a take the dialog measured, 16 or over, voice not changing, statistics leaving (client) | Children's data; labels with no take; a Send that sends nothing | VF49, VF50, VF51, VF52, VF54, VF62 |
| A hidden field and two timers (client; ingest re-checks the timers) | A script that fills every field; a Send faster than a person reads (under 15 s from Start, 1.5 s from the question) | VF48, VTY69, VTY70 |
| The ingest's own gates (origin, automation flag, per-address and per-browser caps) | The bulk of automated traffic | events.js tests |
| A `finder_done` from the same browser in the six hours before | A label posted straight to the API with no take | VTY58, VTY59, VTY60 |
| Each note between E1 and C7, a band 6 to 36 semitones wide, the shift inside the band | Values no voice has | VTY71, VTY72 |
| The lowest note, song centre and highest note within three of the finder's sigmas (9, 9 and 12 semitones) of the named type's literature anchors | A bass who says soprano; the gate never follows the moved anchors, so it cannot be walked | VTY51, VTY52 |
| Twenty labels a day per address block (an IPv4 address or an IPv6 /56) | One network making up browser ids | VTY61 |
| One label per browser id, the latest; a refused label deletes the earlier | One browser voting many times; a label kept after its maker changed their mind | VTY62, VTY63 |
| Weight: teacher 1, self 0.5; named before the result 1, after 0.5 | Self-placement and anchoring on the result counting as a teacher's word | VTY57, VF53 |
| A weighted median per cue and type, shrunk toward the literature by 25 labels' worth of weight, at least 3 labels to move, at most 3 semitones from the literature | Fewer than half the weight moving an anchor; a few labels replacing the literature; any number of agreeing labels carrying an anchor further | VTY53 to VTY56 |
| The page takes served anchors only with version 1, six finite values per cue, each within 3 semitones of the literature | A wrong, old or tampered answer | VTY76 to VTY83, VF58 to VF61 |

### What the best expert would object to, and the answer

1. **"Self-reported voice types are unreliable."** They are, which is why
   no single label counts: a teacher's word weighs twice a self-placement,
   and the anchors move by a weighted median, which half the weight must
   agree on, shrunk toward the literature. This follows the treatment of
   noisy annotators since Dawid and Skene (1979), and confident learning's
   rule of dropping labels the measurement contradicts (Northcutt, Jiang
   and Chuang, 2021): the plausibility gate drops a label whose take the
   named type rules out. Ibrahim and others (2024) review these annotator
   models; all of them assume most labellers mean well, so labels that are
   wrong on purpose need a bound of their own, which the trust region is.
2. **"Anyone can poison it."** Without an authority that vouches for each
   person, Sybil identities cannot be prevented, only bounded (Douceur,
   2002). The bounds: a measured take per label, one label per browser,
   twenty a day per address block, and a coordinate-wise median, whose
   breakdown point is one half (Yin and others, 2018). Past all of them,
   an attacker with many address blocks and patience can still move an
   anchor, but by at most three semitones, about one of the finder's
   sigmas; a type two steps away cannot be reached. The honeypot only
   stops scripts that fill every field (the Drupal Honeypot module's hidden
   field and time limit); a direct API poster skips it and meets the
   server gates instead.
3. **"The result will anchor the answer, and the anchors will chase their
   own output."** People who have seen a result drift toward it (Tversky
   and Kahneman, 1974), and a model whose output shapes its training data
   can settle on its own errors (performative prediction: Perdomo, Zrnic,
   Mendler-Dünner and Hardt, 2020). A type named before the result (picked
   by hand, then tested) weighs twice one named after it, and only if it
   was not changed on the result screen. The gates and the trust region
   are measured from the literature, which never moves, so no sequence of
   labels can walk them.
4. **"Who answers is not who sings."** People with teachers are trained
   singers, and people surprised by a result answer more. The anchors
   describe the people who answer, and shrinkage keeps them near the
   literature until many have. Not solved: an open gate (§14).
5. **"Real time is reckless; review a batch first."** Pablo chose real
   time (2026-12-07). What makes that safe enough is that the worst a
   batch could do is bounded before it arrives: three semitones, with the
   page refusing anything past it. The cost is that a wrong move shows
   within minutes and is undone only by better labels or a redeploy.
6. **"Notes are personal data."** Five notes at half a semitone and two
   durations, under a random browser id, with no audio, no account and no
   result screen, sent only on Send, under the same consent and opt-out as
   every count, never for children. Forget deletes it, the sweep deletes it
   after 180 days, and the privacy page names it.
7. **"Why not learn from everyone's take, not only the labelled ones?"**
   Unlabelled takes say where voices are, not which type they are; using
   them would fit the anchors to the finder's own guesses (objection 3).

### What the open datasets can and cannot say

VocalSet (Wilkins, Seetharaman, Wahl and Pardo, ISMIR 2018; CC BY 4.0) has
20 professional singers, each with a type in their readme. Replayed through
the finder's own detector and estimate (`qa/eval/voice-type-replay.mjs`,
which reads 381 pinned files out of the 6 GB archive by range requests):

| Measure | Result |
| --- | --- |
| Singers with a finder type (the countertenor has none) | 19 |
| The readme's type among the finder's names | 17 of 19 |
| The readme's type first | 10 of 19 (11 before the replay took the engine's clarity, §20) |
| Speaking pitch alone gives the readme's type | 13 of 19: 9 of 9 women, 4 of 10 men |
| Missed | both basses (male4, male8): named baritone and tenor |

The pitches VocalSet's singers sing are fixed by its written exercises, so
the lowest and highest notes and the song centre reflect the sheet, not
the voice: every man's lowest note sits near C3 because the sheet's does,
which is why both basses are missed. Only speech is the singer's own. The
replay separates women from men and checks that the pipeline runs end to
end on real voices; it cannot test placement within a sex, and it sets no
anchor. The live labels are what can.

### Cost

The public GET reads one row and writes nothing; an instance holds the
answer a minute and the CDN five. The anchors are worked out on the
ingest's POST, which writes anyway: at most every five minutes once a label
has arrived, or daily, from at most the newest 5,000 labels of the last 180
days (an index on `at`). A batch that carried a label looks whether they are
due; any other batch looks at most once a minute per instance, one row read,
so a quiet spell's last label is worked in by the next visitor's statistics
rather than waiting for the next label. A label costs one read (the take),
the address block's counter (the worker's usual rate-limit row, one or two
statements) and one write; a batch adds one more, the change mark. No
request reads every label (VTY65, VTY84 to VTY88).

### Trade-offs

- **Near real time, not instant.** About twelve minutes from a label to a
  page, so that the labels are read at most once per five minutes, not per
  visit, and the public GET never writes.
- **Bounded, not unbounded, learning.** A population whose true anchors
  sit more than three semitones from the literature is learned only up to
  three; widening that bound should need a person to look first.
- **The honeypot is a speed bump.** It stops form-filling scripts; the
  server's gates carry the weight.
- **Labels from shared devices.** One label per browser id means a family
  device holds the latest person's label only.

### Sources

Dawid A. P., Skene A. M. (1979), Maximum likelihood estimation of observer
error-rates using the EM algorithm, *Applied Statistics* 28(1). Douceur J.
R. (2002), The Sybil attack, IPTPS. Efron B., Morris C. (1975), Data
analysis using Stein's estimator and its generalizations, *JASA* 70. Ibrahim
S., Traganitis P. A., Fu X., Giannakis G. B. (2024), Learning from
crowdsourced noisy labels: a signal processing perspective, arXiv
2407.06902. Northcutt C., Jiang L., Chuang I. (2021), Confident learning:
estimating uncertainty in dataset labels, *JAIR* 70. Perdomo J., Zrnic T.,
Mendler-Dünner C., Hardt M. (2020), Performative prediction, ICML. Tversky
A., Kahneman D. (1974), Judgment under uncertainty: heuristics and biases,
*Science* 185. Wilkins J., Seetharaman P., Wahl A., Pardo B. (2018),
VocalSet: a singing voice dataset, ISMIR. Yin D., Chen Y., Ramchandran K.,
Bartlett P. (2018), Byzantine-robust distributed learning: towards optimal
statistical rates, ICML. Drupal Honeypot module (hidden field and time
limit), drupal.org/project/honeypot.

### Release evidence and scientific limits (2026-12-08 review)

VocalSet (https://zenodo.org/records/1203819) is a small professional-singer corpus; its labels and replay task are not independent validation on novice users and consumer microphones. A teacher placement reported by the user is weak supervision, not verified expert ground truth. The literature plausibility gate also truncates disagreement, so an apparent improvement on accepted labels cannot prove population improvement. Treat the bounds as a damage limiter, not a guarantee of accuracy. Before describing live adaptation as validated or superior to the fixed prior, pre-register a separate singer-disjoint and device-disjoint evaluation, report per-type coverage, top-1/top-k accuracy and abstention with uncertainty, audit missing cues and low-register/bass coverage, compare against a frozen prior with no evaluation leakage, and document rollback criteria. Review poisoning, consent/erasure, cold-start and mixed-client-version behavior with realistic independent negative controls. Do not claim that voice type is a diagnosis or a fixed personal identity.

Malformed-label counterexample: JavaScript's `in` operator includes inherited names (e.g. constructor, toString, __proto__). Accept only own enumerated source and timing keys; VTY89/VTY90 and the invalid-input table exercise the rejected values. An accepted unknown enum could produce a non-finite weight. This is an input-validation correction, not proof of resistance to coordinated poisoning.

## 18. The page to share (voz/, voice/), 2026-12-11

Pablo asked for "a shareable site … that is the voice type finder" which then leads people to the main app, with
finding the voice type as the hook.

**Routes compared.**

| Route | What a friend sees in the chat | Taps to the test | Cost and risk |
| --- | --- | --- | --- |
| A. Keep sharing the app's deep link (`/#tipo-de-voz`) | The app's general preview ("Canto y oratoria…"): nothing about the test | 1 | None, but the preview sells something else |
| B. A standalone finder page with its own scripts | The test's preview | 1 | The finder borrows the app's practice engine (one microphone, `js/voice-finder.js` header); a second copy of the engine is a second place for the iOS microphone rules to break |
| **C. A static page per language whose one button opens the finder in the app (chosen)** | The test's preview, with its own picture | 2 | One extra tap; no new code path for the microphone |

A chat app draws a link from the page's own tags without running scripts, so the preview can only change with a
separate address (GitHub Pages sends no per-path headers). Route C gets that preview and reuses the finder that the
spec suite already drives through a synthetic singer. After the result, the finder's own "Empezar mi plan" opens a
set in the app: that is the hand-off to the main site Pablo described.

**How the page is written.** One question as the title (the finder's own `introTitle`), one button above the fold
on a 360 x 740 phone, repeated at the end. The copy follows Hormozi's value equation as a checklist, using only
claims the finder keeps: the outcome (your comfortable notes, the voices yours resembles, a plan in your range), the
likelihood (measured by your microphone, two names when two fit, a teacher refines it), the time (4 minutes, the
result at once) and the effort (free, no account, nothing to install). The question title is an information gap
(Loewenstein 1994): the page names what the visitor does not yet know about themselves and answers it in four
minutes. No numbers of users, no countdown and no scarcity: there are no such figures to show, and inventing them
would break the "honest estimate" the finder promises.

**What holds it.** `tests/node/voice-landing.test.mjs` reads the page's title, its four minutes, "your voice never
leaves this device" and its under-16 rule from the finder's own copy, so a finder that changes one fails until the
page says the same; it also checks the preview tags (absolute 1200 x 630 PNG, og:url and canonical the page's own),
hreflang both ways, the button's address against the finder's deep link and its `src` rule, and that the page loads
nothing from another site and runs no script. `tests/voice-landing.spec.js` opens each page as a stranger on a
phone (nothing stored, no tour seen), checks the button is above the fold, presses it and expects the finder in
front with nothing over it. Planted defects LND1–LND6 (Node, `voicetype` set) and VF67–VF68 (browser).

**Counting.** `finder_open`, `finder_done` and `finder_share` carry `via`: "landing" when the address has
`?src=voz` or `?src=voice` (the pages' buttons), "app" otherwise. Only those two values exist, so nothing else in
the address leaves on an event. The share sentence's link is now the page in the singer's language.

**Trade-offs, stated.**
- One more tap before the test for a friend who opens a shared link. The gain is a preview about the test instead of
  the app's general one. `via` lets the two be compared: if `finder_done` per `finder_open` from "landing" falls well
  below "app", the page is costing more than its preview earns.
- The page itself is not counted (it runs no script, so it stays a fast, script-free first impression). A visit that
  never presses the button is invisible; only the button press onward is counted.
- A shared visit and any other visit to the page look the same (`via: "landing"` for both): telling them apart needs
  a script on the page or a second address.
- The preview's words are fixed per language: a chat cannot show the sharer's own result, because the picture is a
  file chosen by the page, not by the link. The sharer's own card still goes as an image where the phone shares files.
- The Cloudflare practice preview (`qa/build-cloudflare-site.mjs`) does not copy these pages; it is a noindex copy of
  the app, so it does not need them.
- `og.png` is drawn by `qa/landing-og.py` (Pillow, Inter) and committed; CI does not redraw it.

## 19. The range against other people's tests

People who finish the test want to know how their range compares. The result now
carries one line under the comfortable range: "wider than at least 53% of 8,867
range tests from another phone app (2026)", or, under an octave, "under an
octave, like 24% of 8,867 range tests from another phone app (2026)".

### What exists to compare with

- **Comfortable range on a phone.** The only published spread we found is the
  Perfect Pitch app's blog, "What is a normal vocal range?": 8,867 tests from
  5 July to 31 October 2026, each a lowest and highest *comfortable* note sung
  into a phone, tablet or computer microphone, after dropping under-13 users,
  low-confidence reads and implausible pitches. Median 17 semitones, middle half
  12.2–23.7. Bins: under 1 octave 24.4%, 1–1.5 octaves 29.3%, 1.5–2 octaves
  22.0%, 2–2.5 octaves 16.6%, 2.5 octaves or more 7.7%. No split by sex or age;
  self-selected users of one app; how long a note had to be held is not stated.
  This is the closest match to what the finder measures (a lowest and highest
  note held steady for a second, on a phone, usually on a first try).
- **Full range in a lab.** Voice range profiles (Hollien 1971; Herbst 2012;
  Andersen 2023; Barsties v. Latoszek 2025) run about 28–38 semitones, because
  they push to the extremes with a trained examiner. A phone's comfortable range
  set against them would put nearly everyone near the bottom. Never used.
- **How many people have each voice type.** No survey has counted it. Choir
  and conservatory counts describe who joins choirs and conservatories, and
  McKinney's "assume medium" is a teaching rule, not a measurement. So the
  finder says nothing about how rare a voice type is, and its honest note says
  why. Since §22 it shows how often each type came up among this site's own
  first tests once there are 1,000 of them, and says that this is not the
  population.

### Why bins and "at least"

The source publishes five bins, not a curve. A percentile read between bin
edges would invent precision the data does not have, so the line says only what
the bins prove: everyone in a lower bin held less than the user's range, so
"wider than at least X%" is true with X the lower bins' total, rounded down. A
range of exactly 18 semitones sits in the 1.5–2 octave bin (each bin includes
its lower bound). The span compared is the one the result shows, from rounded
notes, so the line and the range above it never disagree.

Under an octave nobody is known to hold less, and "wider than at least 0%"
reads as last place, so that bin says which group the user shares instead: a
quarter of the reference tests.

### Who gets the line

A measured result, named or unclear, gets it. A hand-picked type was never
measured; a voice still developing (under 16, or changing) would be compared
with a sample that is mostly adults and teenagers over 13. Neither gets a line.

### Trade-offs

- **Another app's protocol.** The reference measured "comfortable" notes with
  its own detector and hold rule. Ours may read a semitone or two differently;
  the bins are three to six semitones wide, so a user near an edge may land a
  bin off. The line names the source as another app so nobody takes it as our
  own measurement.
- **Tests, not people.** The source counts tests, and a person may have taken
  several. The line says "tests".
- **First tries understate range** (Printz 2018 retest gain +1.4 semitones).
  Both sides are mostly first tries, so the comparison is fair, but neither is
  a ceiling.
- **Competitive framing.** A comparison can discourage someone with a small
  range. The lowest bin's wording says the range is common, not that it ranks
  last; nothing grades the range as good or bad.
- **Replace with our own data.** The better reference is this app's own
  anonymised ranges ("compared with N people who took this test"). Built in
  §22: from 1,000 first tests the line sets the range against them instead.

### The anchors against the literature and recorded singers

- The **high** anchors sit 2–5 semitones under McKinney's tops: right for an
  untrained comfortable top.
- The **register shift** anchors equal Miller's passaggio pitches (tenor G4,
  baritone E4, bass C♯4/D♭4, soprano E♭4, mezzo E4, contralto G♯4).
- The **low** anchors were described in the code as "narrowed"; they are not.
  The men's equal McKinney's floors. The mezzo's G3 and the soprano's A3 sit
  under the usual textbook lows (mezzo A3; soprano B♭3 to C4). Moving them to
  57 and 58–59 is supported by the textbooks, but the low note carries 0.35 of
  the score and no agreement data exists yet, so a move would shift who is named
  mezzo or soprano with nothing to check it against. **Proposed, not changed**:
  the calibration in §17 can move each anchor by up to three semitones once
  people a teacher placed report in.
- **Famous recorded singers** are a weak check. Published "vocal range" figures
  for named singers come from fan sites that count every note ever recorded,
  often in falsetto or edited, which is a full range, not a comfortable one.
  One peer-reviewed case shows the risk: Herbst et al. 2016 (Logopedics
  Phoniatrics Vocology) found Freddie Mercury was probably a baritone who sang
  as a tenor, and the four-octave claim unsupported. So fan-site ranges are
  never used, and recorded singers never set an anchor. §21 measures the
  recordings themselves, which checks the order and spacing of the types and
  nothing more.

## 20. Rough recordings: the degraded replay and the room check (2026-12-14)

Pablo asked (2026-12-09) to "consider adding artifacts and degrading the
recordings on purpose following best practices of signal robustness and ml
on audio and low quality devices ... to improve the reliability". The finder
is used on phones, in flats with a television on, a fan or people talking.
This section measures what that does to its answer and adds the one guard
the evidence supports: a room check that says when the background was loud
enough to move the notes.

### Routes compared

1. **Measure, then warn per step (built).** Replay real singers with the
   damage added on purpose, find the level at which answers start to move,
   and tell the singer at that step, while a redo is one press away.
2. **Refuse to answer over noise.** Safer on paper, but a person in a noisy
   flat would get nothing, and the numbers below show the estimate mostly
   fails safe on its own (it mostly says "unclear" rather than naming a
   wrong type).
   Rejected; the confidence cap below keeps the answer honest.
3. **Denoise before the detector** (spectral subtraction, RNNoise, the
   browser's own noise suppression). Suppressors reshape harmonics and leave
   "musical noise" that a pitch detector reads as notes, and the finder asks
   the browser for no processing at all on purpose. Rejected.
4. **Train a learned detector with noise augmentation** (SPICE trains with
   SNR drawn from −5 to 25 dB; PESTO trained with noise holds 83 % RPA at
   0 dB where its clean-trained twin falls to 50 %). The best route for the
   detector in the long run, and a project of its own: a model on the page,
   its size and its own benchmark. Recorded, not built.

### What was replayed

`qa/eval/voice-type-degraded.mjs` runs the VocalSet replay of §17 (19 typed
singers, 381 files, the shipped detector and estimate) once clean and once
per condition, and compares each singer's answer and each cue with the same
recording clean: a paired comparison, the corruption-minus-clean measure of
Hendrycks and Dietterich (2019).

- **Phone and room**, the pitch benchmark's suite (`qa/eval/degrade.cjs`):
  telephone band, an 8 kHz mu-law call, clipping at half and a fifth of the
  peak, rooms with RT60 0.3 s and 0.8 s, automatic gain, 5 % packet loss.
- **Background noise at a stated SNR**: pink noise (a fan, traffic) and the
  babble of four other VocalSet singers talking at once (competing voices,
  the hardest noise for pitch detectors in Jouvet and Laprie 2017), at 20,
  10 and 5 dB. The SNR is the recording's active level (a simplified ITU-T
  P.56: its 20 ms frames within 30 dB of the loudest) over the noise's RMS.
  Home recordings with body-worn recorders centre on about 10 dB (Wu et al.
  2018, older adults with hearing loss; context for the levels only).
- **The rows a bass's lowest note is exposed to**: mains hum (60 Hz and five
  harmonics) 30 and 20 dB under the voice, and a low-cut filter (2nd order
  at 100 Hz; 4th order at 150 Hz, harsher than Android's CDD recommends). Chrome,
  with the finder's constraints (no echo cancellation, noise suppression or
  gain control), runs no WebRTC filter at all, so a low-cut is a phone
  maker's processing.
- **Negative controls**: each interferer alone, as it was mixed, with no
  singer. A mixture that passes means nothing if the interferer alone would
  pass too.
- **Repeats**: the noise rows again with two more draws of the noise and
  the crowd for every file (`--seed 1`, `--seed 2`).

### A root cause found before the numbers: the replay's confidence

The first run gave every frame with a pitch the finder's fallback
confidence, 0.7. The page never does: the engine hands it the detector's
clarity, and the finder keeps a frame only at 0.6 or more. In noise the
detector names a pitch in hiss with a clarity well under 0.6, so the replay
kept frames the page drops and overstated what noise does. The replay now
takes the engine's clarity, as the page does (`each frame's confidence is
the engine's clarity`, VTR1). The clean figures moved with it: 17 of 19
listed, 10 first (11 before; §17's table is updated).

### Results

Each row against the same recordings clean. "Changed" is a singer whose
names changed; "unclear" is an answer with no type. The room check columns
are below.

| Condition | Listed | First | Unclear | Changed | Room check warned | Changed, not warned |
| --- | --- | --- | --- | --- | --- | --- |
| Clean | 17 | 10 | 0 | | 0 | |
| Telephone band, mu-law call, clipping, packet loss | 17 | 10 | 0 | 0 | 0 | 0 |
| Room, RT60 0.3 s | 17 | 10 | 0 | 0 | 0 | 0 |
| Room, RT60 0.8 s | 17 | 10 | 0 | 2 | 1 | 2 |
| Automatic gain | 17 | 11 | 0 | 1 | 0 | 1 |
| Low-cut, 2nd order at 100 Hz | 17 | 11 | 0 | 1 | 0 | 1 |
| Low-cut, 4th order at 150 Hz | 17 | 10 | 0 | 0 | 0 | 0 |
| Pink noise, 20 dB | 17 | 10 | 0 | 0 | 2 | 0 |
| Babble, 20 dB | 17 | 10 | 0 | 0 | 3 | 0 |
| Pink noise, 10 dB | 17 | 10 | 0 | 0 | all | 0 |
| Babble, 10 dB | 15 | 9 | 2 | 6 | all | 0 |
| Pink noise, 5 dB | 13 | 9 | 5 | 8 | all | 0 |
| Babble, 5 dB | 9 | 4 | 9 | 12 | all | 0 |
| Mains hum 30 dB under | 17 | 10 | 0 | 0 | 0 | 0 |
| Mains hum 20 dB under | 8 | 5 | 11 | 13 | 10 | 4 |
| Pink noise alone (control) | 0 | 0 | all | | none: no voice heard | |
| Babble alone (control) | 2 | 1 | 18 | | all | |
| Hum alone (control) | 0 | 0 | all | | none: no voice heard | |

**Three draws.** The noise rows again with other noise and another crowd
for every file (`--seed 1`, `--seed 2`):

| Row | Changed (draws 0, 1, 2) | Changed, not warned |
| --- | --- | --- |
| Pink noise, 20 dB | 0, 0, 0 | 0 |
| Babble, 20 dB | 0, 1, 2 | 1 (draw 1: female3, who became "unclear") |
| Pink noise, 10 dB | 0, 0, 0 | 0 |
| Babble, 10 dB | 6, 4, 2 | 0 |
| Pink noise, 5 dB | 8, 6, 8 | 0 |
| Babble, 5 dB | 12, 14, 14 | 0 |

Of 77 answers the noise changed over the three draws, the room check
warned 76.

What the rows say:

- **The phone is not the problem; the room's sound is.** Band limits,
  codecs, clipping and packet loss change nothing. A hard room (RT60 0.8 s)
  and automatic gain each flip one or two near-ties between neighbouring
  types, the kind of answer the result already gives two names for (two of
  those flips put the right type first).
- **Damage mostly fails safe.** Most right answers the damage cost became
  "unclear", not a wrong type. Over the three draws four became wrong
  types, every one at 5 dB and every one warned: a soprano in babble, and
  two men in pink noise (one of them in two draws). The agreement rule (§5:
  the held notes and the song must agree) does that work. In the controls,
  the babble alone gets a name for 2 of the 20 singers' recordings (their
  own types turn up by chance in the crowd's), and the room check warns on
  all 20.
- **Babble is worse than pink noise at the same level**, as the pitch
  literature finds: at 10 dB pink noise changes no answer in any draw,
  babble changes two to six. Competing voices are periodic, and the
  detector follows them into the gaps.
- **Hum 20 dB under the voice moves the lowest note down about an octave**
  (median 11.8 semitones, 13 singers). Root cause: where the voice is soft,
  the hum and the note share a long common period, and the detector reads
  that period (about 61–65 Hz) as the note. Raising the finder's floor from
  55 to 63 Hz does not help, because the misread sits above it; it was
  tried and put back. 30 dB under, the hum changes nothing.
- **Octave and third-harmonic slips** remain even at 20 dB in a few takes
  (11 held notes in about 7,400). A subharmonic check does not separate them
  from real holds. A detector limitation, recorded and not patched.

### The room check

`voiceOverRoom` in js/voice-type.js estimates, for each step, how far the
voice stood over the room: the median level of the frames the finder keeps
as voice over the 20th percentile of the rest (the gaps, breaths and the
quiet a step ends on). Voice against gaps is snreval's SNR_VAD (Ellis 2011)
with the finder's own voice detection; a low quantile of the gaps is the
noise floor as minimum statistics takes it (Martin 2001), because the gaps
also hold breaths, consonants and note tails, which a mean would count as
room. Fewer than 10 frames of voice or of room is unknown, and unknown
never warns.

Under 15 dB (NOISY_DB) a step is noisy:

- the step says there was a lot of background sound that can hide or move
  notes, and puts Repeat first, as the primary button with the focus; Next
  stays one press away;
- the result carries a caution and is never shown with one name first (its
  confidence cannot reach "medium"), and a noisy earlier take never counts
  as the retest that agrees;
- it never asks the teacher question, so the calibration of §17 never
  learns a room's noise as a voice;
- the kept result keeps the flag (`noisy`), so a reopened result still says
  so.

The frame levels stay on the device. Nothing new is sent: `finder_done`
carries what it did before.

**Why 15 dB.** Every take of the clean and noise rows, binned by its own
room level, and how many moved (a cue more than a semitone away from the
same take clean, or heard in one and not the other):

| Room check | Takes | Moved |
| --- | --- | --- |
| 0–5 dB | 279 | 79 % |
| 5–10 dB | 923 | 59 % |
| 10–15 dB | 344 | 35 % |
| 15–20 dB | 421 | 10 % |
| 20–25 dB | 197 | 9 % |
| 25 dB and over | 471 | 2 % |
| Unknown (too few frames) | 32 | 3 takes |

At 15 dB and over a take moved in 6 % of takes (69 of 1,089); under it in
57 % (889 of 1,546). The other two draws give 6 % and 7 % over, 56 % and
58 % under. The threshold holds in both halves of the singers (alternate
singers: 7 % and 6 % at 15 dB and over, 60 % and 55 % under; by sex: men
5 % and 53 %, women 8 % and 63 %). No clean take reads under 20 dB. Of the
device and room rows (4,191 takes through a phone chain, a room, hum 30 dB
under or a low-cut filter), 7 read under 15: 6 in the hard room, whose
reverberation fills the gaps, and 1 under automatic gain. None of those 7
moved. On a phone in a quiet room the warning almost never shows.

**What it catches.** Every answer the noise rows changed at the first draw
was warned (26 of 26), and 76 of 77 over the three draws. The controls:
the pink noise and the hum alone give no voice frames at all, so their
rooms are unknown and they warn nothing; the babble alone is warned in 379
of 381 takes. What it misses is damage the level does not show: the hum
20 dB under (4 of 13 changed answers not warned), the hard room's
reverberation, and one babble take at 20 dB in draw 1, where a talker's
held vowel became the singer's lowest note and the answer became
"unclear".

### What the best expert would object to, and the answer

- **"The threshold was tuned and reported on the same 19 singers."** It was
  read off the risk table, and the table is reported on the same takes. The
  split halves and the two extra noise draws show it does not hang on a few
  singers or one draw of noise; they are not held-out data. Singers and
  noise held out entirely, and real phones in real homes, are the open gates
  below.
- **"A voice-activity estimate of SNR is circular in noise."** In babble the
  detector takes some talker frames for voice, so the voice's median sinks
  toward the crowd and the estimate falls, which errs toward warning. In
  steady noise the gaps' low quantile is the noise floor itself. Both
  controls behave as expected.
- **"Warn, not abstain, lets a wrong answer out."** The answer under noise
  is capped at low confidence and keeps both names; the evidence above
  shows it mostly turns "unclear" first, and the four that turned wrong
  were all warned.
- **"Synthetic mixing is not a real room."** Correct. Mixing at a stated SNR
  isolates the noise; a real room adds reflections from a table, the phone's
  own processing and a voice raised over the noise (about 0.5 dB per dB of
  noise, the Lombard effect). Real paired recordings are the gate.

### Trade-offs

- **A warning, not a refusal**: people in noisy homes still get a result,
  marked as a first estimate. The cost: a noisy result can still be shared,
  and the share image does not carry the caution.
- **One threshold for every step.** The speaking step and the song have
  fewer gaps; a step that is sung through has an unknown room and never
  warns.
- **Level only.** Hum and reverberation move notes without lowering the
  level ratio much; the check misses them, and the agreement rule is what
  turns most of that damage into "unclear".
- **19 trained singers, synthetic mixing, one recording chain, three
  draws.** The numbers are evidence for the order of magnitude, not a
  calibrated rate for the public.

### Open gates

1. Record 6–10 singers in 3–4 real homes, at once into a reference
   microphone and into phones with the browsers the finder runs in, and
   check that the simulated rows predict the real ones.
2. Hold singers and noise recordings out of the threshold's choice.
3. Measure the processing Android's MIC and CAMCORDER sources and iOS
   apply with the finder's constraints (a sine sweep and a held two-tone
   note), which no specification fixes.
4. A targeted hum guard and a learned detector, each with its own
   benchmark.

Tests: `tests/node/voice-type.test.mjs` (the room level on built frames,
with breath gaps and a creak tail as controls; unknown with too few frames
or no levels; a noisy take for each of the five steps at 14 and 16 dB),
`tests/node/voice-type-replay.test.mjs` (clarity and level per frame, the
room of the take that held each note), `tests/node/voice-type-degraded.test.mjs`
(the P.56 level, mixing at a stated SNR, pink noise, the babble's talkers,
hum, the Butterworth low-cut's −3 dB corner, interferers alone, the repeats'
fresh draws, the scoring and the risk table), `tests/node/voice-room-copy.test.mjs`
(every line in both languages, and the too-short screen promises no
estimate), and `tests/voice-finder.spec.js` ("over a loud fan": the step,
Repeat first and focused, the caution, no teacher question, the kept flag;
"too short to estimate": its own line, with a quiet take as the control).
Mutants: VTY98–VTY108, VTR1–VTR3, VTD1–VTD7, VF70–VF76.

Sources: Ellis D. (2011), snreval. Hendrycks D., Dietterich T. (2019),
Benchmarking neural network robustness to common corruptions and
perturbations, ICLR. ITU-T P.56 (2011), Objective measurement of active
speech level. Jouvet D., Laprie Y. (2017), Performance analysis of several
pitch detection algorithms on simulated and real noisy speech data,
EUSIPCO. Martin R. (2001), Noise power spectral density estimation based on
optimal smoothing and minimum statistics, IEEE TSAP 9(5). Gfeller B. et al.
(2020), SPICE: self-supervised pitch estimation, IEEE/ACM TASLP. Riou A. et
al. (2023), PESTO: pitch estimation with self-supervised transposition-
equivariant objective, ISMIR. Wu Y.-H. et al. (2018), Characteristics of
real-world signal-to-noise ratios and speech listening situations of older
adults with mild-to-moderate hearing loss, Ear and Hearing 39(2). Pearsons
K. S., Bennett R. L., Fidell S. (1977), Speech levels in various noise
environments, US EPA-600/1-77-025.

## 21. Famous singers' recordings: order and spacing (2026-12-14)

Pablo asked (2026-12-09) to "validate the proposed ranges from famous
historical singers of the different types as famous historical recorded
baritones, sopranos etc." §19 rules out the published ranges of named
singers (fan sites count every note ever recorded). What can be measured is
the recordings: how high or low each singer's voice actually sits in a song,
read by the finder's own detector and frame rules.

### What was measured

`qa/eval/historical-singers.mjs` with `qa/eval/historical-singers.v1.json`:
two singers per finder type, each one whose type the reference works agree
on (Baker's Biographical Dictionary, the Library of Congress's role field),
recorded 1903–1924 and in the US public domain under 17 U.S.C. 1401 (the
Music Modernization Act). Files come from the Library of Congress National
Jukebox and archive.org, pinned by SHA-256 and never committed; `--fetch`
downloads and checks them and ffmpeg decodes them to mono 22.05 kHz.

| Type | Singers (recording) |
| --- | --- |
| Soprano | Melba (Ave Maria, Otello, 1910); Gadski (Du bist die Ruh, 1903) |
| Mezzo | Gerhardt (An die Musik, 1911); Kirkby Lunn (Printemps qui commence, 1915) |
| Contralto | Schumann-Heink (Der Tod und das Mädchen, 1907); Homer (Mon cœur s'ouvre à ta voix, 1906) |
| Tenor | Caruso (Celeste Aida, 1904); McCormack (Il mio tesoro, 1916) |
| Baritone | De Luca (Il balen, 1917); de Gogorza (O du mein holder Abendstern, 1909) |
| Bass | Plançon (Qui sdegno, 1905); Chaliapin (Pilgrim's song, 1924) |

Two more, Julia Culp and Maria Gay, are measured and left out of the test
because their type is disputed (contralto or mezzo).

Each recording is described by the frames the finder would keep (clarity at
least 0.6, the 5-frame median): the 10th, 50th and 90th percentiles of the
voiced pitch, and the lowest and highest notes held a second. The middle
(50th percentile) is the measure; the 10th is pulled down wherever the piano
or the orchestra plays alone. Within each sex the three types are tested for
order with Jonckheere's J (every pair of singers across every pair of types,
counted when the lower type sings lower), and the p-value is exact: the share
of all 90 ways to deal the six middles into three pairs whose J is at least
as large. That deal is the shuffled-label control, built in.

### Results

| | Lower type | Middle type | Upper type | Pairs in order | Exact p | Step between types | Above the centre anchors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Men | bass 56.1 (G♯3) | baritone 59.4 | tenor 62.2 | 11 of 12 | 0.033 | 3.0 ST (anchors 3.0) | +6.1, +6.4, +6.2 ST |
| Women | contralto 66.1 | mezzo 68.7 | soprano 71.7 | 9 of 12 | 0.167 | 2.8 ST (anchors 3.0) | +8.1, +7.7, +7.7 ST |

- **Men**: the order holds, and the step from type to type matches the
  anchors' three semitones. The one pair out of order is Chaliapin (57.8)
  over de Gogorza (57.4), in a song written for baritone.
- **Women**: the means are in order with the same spacing, but three pairs
  are not, and with two singers a type that is not significant. Homer sings
  Dalila's aria at 70.1, higher than both mezzos' middles.
- **The offset is uniform.** Every type sits 6 (men) or 8 (women) semitones
  over the finder's untrained centre anchors, by the same amount for each
  type. Trained performers singing arias sit far above an untrained
  person's comfortable middle; the offset says the recordings are in a
  different register of use, and nothing about the anchors' absolute notes.
- **Written ranges.** Where a part's written range is sourced, the middle
  80 % should sit inside it, give or take the transfer's half semitone.
  Plançon's (F♯2–C♯4) does. McCormack's top (G♯4) agrees with the part's A4,
  and his low tail (B2) is the orchestra under a D3 floor.
- **The finder's own answer** on an aria is mostly unclear or wrong, as
  expected: an aria is not the five steps, and the estimate reads speech,
  held notes and a song together.

### What the best expert would object to, and the answer

- **"The repertoire decides the result."** Largely, yes. A composer fixes an
  aria's tessitura for its voice part, so ordering the types by a recording's
  middle partly re-measures what was written; Chaliapin's song is written
  for baritone, and Dalila's music is sung here by a contralto and a mezzo.
  What the audio adds is that the shipped detector and frame rules recover
  that order and spacing from band-limited acoustic recordings, singer by
  singer. That is a consistency check of the anchors' spacing, the weakest
  kind of evidence, and it is reported as such.
- **"Acoustic recordings miss the low fundamentals."** Horn recording kept
  little below a few hundred hertz, so a bass's fundamental is weak and the
  detector reads the period from the harmonics. An octave error would move
  a middle by 12 semitones; none of the middles is that far from its
  neighbours, and Plançon's sits inside his written range.
- **"Transfers are at the wrong speed."** Engineers set each transfer's speed
  by ear (the Library of Congress's "Making the Jukebox"; CHARM; DAHR's
  playback-speed notes): assume ±50 cents at best, and a semitone cannot be
  ruled out. The step and the order tolerate that; an absolute note would
  not. A spectral estimate of each transfer's tuning was tried and dropped:
  on synthetic melodies tuned exactly to A440 it reads +45 to +49 cents once
  vibrato reaches opera's ±50–75 cents.

### Decision

No anchor moves. The spacing agrees with the anchors and the absolute notes
are untestable here. Copyright check: the manifest records each file's
public-domain basis; Kirkby Lunn's transfer is a mid-1920s reissue, so its
first issue (likely 1915) is not confirmed, and the harness keeps no copy of
any file. Tests: `tests/node/historical-singers.test.mjs` (the manifest's
sources and pins, J with ties, the exact p over 90 deals, the frame rules on
synthetic songs, the written-range rule, the summary); mutants VTH1–VTH3.

## 22. How often each type and range came up here: anonymous counts (2026-12-14)

Pablo asked, on 9 December, for "a distribution ... about how many people are
each type, how many people have n-semitones ... so we can show how rare or what
% of population shares their characteristics or they have more semitones than".
No survey has counted voice types (§19), so the only honest distribution is
this site's own. On 14 December he chose "Yes, anonymous counts": with
statistics on, the result's type and range go to the server as counts with no
browser id, and each share appears once it rests on 1,000 results.

### What is counted, and when

A singer's **first quiet measured test** on a profile adds one count: the type
the finder named first (or `unclear` when it named none) and the comfortable
span in whole semitones, the rounded top note minus the rounded bottom one, as
the result's own fact shows it (`js/voice-type.js countOf`). Never counted: a
noisy take (§20), a voice still developing (that kind of result says under 16
or on hormones), a hand-picked type, a rest day, too little heard, a span
outside 6–36 semitones. "First" means no earlier result kept on the profile
would have counted, sent or not: a retaker is one result, not ten, and the
counts are first tries like the Perfect Pitch reference (§19). An earlier noisy
take or hand pick does not stop the first real one.

The page posts `{v: 1, type, span}` (plus `consent: "granted"` where the law
asks first) to `POST /v1/voice-type/counts`, no-cors, only while statistics
leave (`VTAnalytics.remoteState().sending`: consent where it is asked, no
Global Privacy Control, not switched off) and never from an automated browser.
No browser id, day, time zone or note goes, and the count is not an event.

The worker (`workers/entitlements/src/voice-counts.js`, schema 12) passes the
batch gates first (kill switch, GPC, automation, the site's origin, a key to
pseudonymise the address, the visitor's yes in an ask-first country), refuses
any body with a field outside `v, type, span, consent`, then allows 30 counts a
day per block of addresses (an IPv4 address or IPv6 /56, under its own HMAC
scope) and 2,000 a day in all, and adds one to a row of `(month, type, span,
n)`. A day already full is refused on a read before the block's bucket is
written, so a flood from fresh networks past the cap writes nothing; the day is
still spent with a write after the block, because two requests can both read
room and only one may take it (Codex review, 15 December). Nothing else is stored, nothing goes to the ingest's daily counters, and
there is nothing for `/v1/events/forget` to delete.

`GET /v1/voice-type/counts` sums the rows (memo one minute, `max-age=300`,
writes nothing) and answers nulls below 1,000 results, then `n` rounded down to
ten, each type's share and, for every span from 6 to 36, the share narrower and
the share at it, to 0.1 %, worked out from the exact counts so the page never
adds up rounded shares. Rounding never crosses an edge the counts did not: some
tests is at least 0.1 % and all but one at most 99.9 %, so 1,999 of 2,000 does
not reach the page as 100 % (where its own "short of all tests never rounds up
to 100 %" could no longer tell), and the share narrower is rounded down, so
"wider than" never says more than the counts.

### What the result shows

From 1,000 results, a named result gains "Tu tipo entre otras pruebas: Barítono
salió primero en el 30 % de 1200 primeras pruebas hechas aquí" ("Baritone came
first in 30% of 1,200 first tests taken here"), and the range line changes from
the other app's tests to "más amplio que el 10 % de 1200 primeras pruebas
hechas aquí" ("wider than 10% of 1,200 first tests taken here"). Shares are
whole percents: under 1 % says "under 1%", a share short of all tests never
rounds up to 100 %, and under 1 % narrower says "among the narrowest" instead
of "wider than 0%". The narrower share is floored, so "wider than" never says
more than the counts. A kept result already on screen is redrawn in place when
the counts arrive, without moving focus. The honest note says the counts come
from people who chose to take the test, that the type is the test's estimate
and not a teacher's, and that it says nothing about how common a voice is in
general. The page refuses served counts on fewer than 1,000 results, with
shares that do not add up to 100 ± 1, or with a narrower share that shrinks as
the span grows.

### Routes compared

1. **The outcome on `finder_done`.** One prop more on an existing event, but it
   ties a type and a range to the browser id and its 180 days of events, which
   the decision ruled out; a "developing" outcome would say under 16 or on
   hormones. Rejected.
2. **Anonymous counters (built).** Nothing that identifies anybody is kept, so
   no single count can be read back, joined or deleted. Costs: duplicates can
   only be stopped by the page (first test per profile), and abuse only by
   address limits.
3. **Local differential privacy** (randomised response: Warner 1965; RAPPOR,
   Erlingsson et al. 2014). Each page would report a randomised type so not even
   the request reveals it. With 7 categories at ε = ln 3, direct randomised
   response keeps the true answer with p = 1/3 and reports each other with
   q = 1/9; the variance of a share's estimate is about q(1 − q)/(n(p − q)²) =
   2/n against at most 0.25/n plain, eight times larger, so the same precision
   needs about 8,000 results instead of 1,000, and far more for 31 spans.
   Rejected for now: the worker already keeps nothing per request, and the view
   this would hide (an address and a type in one request, in transit) is one the
   worker does not store.
4. **The teacher labels** (§17). Only people a teacher placed, a biased few.
   Rejected as a population.

### Why 1,000, and why rounded

At 1,000 results the 95 % interval of a share is at most ±3.1 points
(1.96 × √(0.25/1000)); a 10 % share is ±1.9. Whole percents on the page sit
inside that. `n` rounded down to ten and shares to 0.1 % behind a five-minute
cache make one count hard to see arrive: a single count moves a share by less
than 1/(n + 1), under 0.1 point from 1,000 on.

### What the best expert would object to, and the answer

- **"Self-selected tests, not the population."** True, and the words say so:
  "first tests taken here", never people or the population
  (`tests/node/voice-range-standing.test.mjs` refuses those words), and the
  honest note says it says nothing about voices in general.
- **"The type is the finder's estimate, not validated against teachers."**
  Also true (§17 is still collecting). The line says which type *came first*
  in the test, and the note says it is the test's estimate.
- **"A script can stuff the counts."** Origin and user agent can be forged.
  What bounds it: 30 a day per block of addresses (one network moves 1,000
  results by at most 3 % a day) and 2,000 a day in all; month rows show an odd
  month, and the owner can delete one. It is not prevented, and nothing rides
  on it but a number on a result screen.
- **"The count and the finder_done event arrive together and can be joined."**
  Not from what is stored: the count keeps no time finer than the month, and its
  address limit is keyed under its own scope, so its rate-limit row never
  matches the events' row for the same address (a test plants the shared scope
  and fails). Cloudflare's own request logs sit outside this code, as for every
  request.
- **"Consent."** Sent only while statistics leave; the worker checks GPC,
  automation and, in an ask-first country, the visitor's yes again.
- **"Why keep the type and the span together?"** One row per type and span is
  one write per count instead of two, and it allows a later range comparison
  within a type. It identifies nobody either way.

### Trade-offs

- First tests only: a singer whose first test was taken with statistics off is
  never counted, and one whose first five later results push the counted one
  out of the kept history (five results are kept) could count again.
- Counts can't be withdrawn: nothing ties a count to anybody, so the privacy
  page says it cannot be deleted on its own and that the totals outlive the
  180-day statistics.
- A test taken while the region question is unanswered is not counted, and
  never will be, because the next test is not a first one.
- Until 1,000 the page shows what it showed before; the shares wait on traffic.
- The 2,000-a-day cap would refuse real counts on a day with more first tests
  than that; raise it with traffic.

### Open

The share image does not carry the share yet; the range against tests of the
same type is stored, not shown.

### Tests

`workers/entitlements/test/voice-counts.test.mjs` (what is kept and nothing
else, the unjoinable key, refusals, gates, block and day limits, the
1,000 boundary and hand-worked shares, rounding and its edges, a full day's
refusal without a write and the race for its last room, the read-only memo);
`tests/node/voice-type-counts.test.mjs` (which test counts, the drift between
page and worker, the sent body, the shares the page accepts, the standing and
type lines); `tests/node/voice-range-standing.test.mjs` (the words);
`tests/node/voice-count-privacy.test.mjs` (the privacy page names what is
sent); `tests/voice-finder.spec.js` "the anonymous counts". Mutants VTY109 to
VTY139 (voicetype set) and VF77 to VF81 (voicefinder-tail): all killed locally.
