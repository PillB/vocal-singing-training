# 66 — "Descubre tu voz": the voice-type finder, its plans, and the exercise review

Round of 2026-12-01. Code: `js/voice-type.js` (measurement, estimate, plans,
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
keyboard, the date and "Provisional estimate · not a diagnosis".

It does not diagnose, rank or predict. A teacher usually needs months of
lessons with a coordinated voice to place a voice type. Range and register
shifts move with practice, age, fatigue, time of day and hormones. A phone
mic in a few minutes cannot do better than "resembles". The copy says so on
the result, and on the share card.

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
  lessons (Doscher 1994).
- **"The label will push people to sing out of their range."** Plans follow
  the measured band, not the label. Which of the two names comes first
  changes no note of the plan (tested).
- **"A share card invites comparison and gatekeeping."** The card shows only
  the names, the band, the date and the disclaimer. The names can be left
  off, so the card shows the band only.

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
- `manual`: a type chosen by hand ("I already know my voice type"), kept as
  the singer's word, with that type's usual band.

Each type is scored by how close each measured cue sits to the type's anchor
(a Gaussian of about one type's spacing), weighted, plus a small prior that
favours medium voices (McKinney 1994: assume medium until shown otherwise).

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
| Speech is a tie-break | ±3 ST moves no score by more than 0.03 | Speaking F0 did not separate tenor from baritone (Nam & Choi 2008; Nam & Kim 2009; O) | tie-break test |
| Third name | when within 0.05 of the second | D | candidates tests |
| Contralto | first only with lessons | Doscher 1994 (P) | contralto test; VTY1 |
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
plan decides only between plans with the same notes. "Start my plan" sets
the exercises' octave and starts the set. The speaking plan leaves the
octave alone.

Finishing a voice plan earns no goal-set milestone in Tu camino. A plan
picked from a four-minute mic test is a starting point, not a goal reached.

## 8. What is kept, sent and shared

- **Kept on the device** (`vt_voice_type_v1`, newest first, five at most):
  status, names, confidence, band, centre, whether a song was sung, the
  shift as one note when heard both ways, zone, date. No audio, frames,
  speech pitch or scores. A result with too little voice is not kept.
- **Analytics** hears `set_start`/`set_complete` with set `voice-plan`, never
  the plan's id. The id would say which band was measured, and
  `vt-developing` would say "under 16 or changing".
- **The share card** is a PNG drawn in the page (1080×1350): brand, names
  (or none), the band on a keyboard, date, disclaimer, link. It is sent as
  a file where files can be shared, as text where only text can, and
  otherwise downloaded. A cancelled share says nothing. Nothing is uploaded.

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

The result is one of `labelled`, `manual`, `developing` or `insufficient`.
The dialog owns no global state other than `vt_voice_type_v1`. It borrows
the practice engine and gives it back on every exit (Close, Escape, page
hidden, mic lost, Start my plan). Atlas row: docs/63.

## 10. The exercise review

All 52 exercises were reviewed against the research
(`data/exercise-evidence.v1.json`). Each has one row: its aim, an evidence
grade, the ledger and reference keys behind it, what was done to its claim,
which voices it serves, and a note.

- **Grades:** 2 moderate (controlled trials or reviews agree on a short-term
  effect in healthy voices), 22 limited (few or small studies, mixed
  results, or a related task), 28 traditional (taught by tradition or a
  teacher's method, with no good study either way).
- **Claims:** 36 kept, 14 softened, 2 neutralised. 18 English and 14 Spanish
  lines were softened where they claimed more than the evidence shows. For
  example, "Volume signals confidence and authority" became "Loudness is one
  of the cues listeners use to judge how sure a speaker sounds…". Three
  steps that said "male range" and one "baritone warm-ups" now speak of the
  singer's comfortable range.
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

In-app copy names no studies on the softened lines. The repository's
evidence gate requires a second reader's reading before any (Name, Year)
appears in the app, and none has been done yet. The sources are in the
review's `refs` instead.

## 11. Tests and planted defects

- `tests/node/voice-type.test.mjs` (32): measurement on synthetic singers,
  busy-page and breath cases, shift both ways at 20–60 frames a second,
  each typical singer's names, sex-independence, gates, plans inside the
  band and safety first, the keyboard, storage, and two singers through the
  real pitch detector.
- `tests/node/voice-type-reference.test.mjs`: module and reference agree,
  every source cited is listed, the "never read" inputs.
- `tests/node/voice-type-sets.test.mjs`: plans resolve in both languages,
  are never listed, run in order, earn no milestone, and send `voice-plan`.
- `tests/node/exercise-evidence.test.mjs`: one row per exercise, softened
  lines gone in both languages, no gendered range, plans use only exercises
  reviewed for their voice.
- `tests/voice-finder.spec.js` (15): every button of the dialog, both
  languages, 320/390 px phones, a refused mic, page hidden, deep link, the
  three share paths and the share image's pixels.
- Mutants: `voicetype` (24: VTY1–VTY24) and `voicefinder` (12: VF1–VF12),
  each killed.

## 12. Trade-offs

- Two names, not one: more honest, less satisfying to share.
- About four minutes, not one: a range quiz would be faster and wrong more
  often.
- Plans move by whole octaves only: between-voices land on the nearer plan.
- Weights and type spacings are derived here (grade D), not fitted to a
  labelled data set: there is none for untrained phone recordings.
- No study names in the app until a second reader reads them.
- Analytics cannot tell which plan was run, by design.
- The finder sends no analytics events of its own, so how many people finish
  or share it cannot be counted yet. A count with no result in it (open,
  finished, shared by file/text/download) is the follow-up; a status would
  say "under 16".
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

## 14. Open gates

- No validation against teacher-placed voices. The anchors are literature
  values and our derivations. A study with teachers' placements would
  replace the D grades.
- Real phones not run in this round (Playwright Chromium with a synthetic
  singer through the real detector).
- The `voicetype` mutant rate in CI is provisional
  (`tests/node/mutation-matrix.test.mjs`). Replace it with the first hosted
  run.
- Not deployed: deployment waits for the Cloudflare account question.
