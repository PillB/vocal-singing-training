# 69 — Pilot protocol: does four weeks with Vocal Studio improve unaided pitch accuracy?

**Status:** pre-registered draft, version 1.0.0, 7 December 2026. Nothing has
been collected. This file is the protocol: the JSON block at the end is the
part `qa/eval/pilot-protocol.mjs` checks on every PR, and the prose explains
it. Any change after registration needs a new entry in `amendments` (the
validator compares the block's hash with the last entry), so an outcome
cannot be switched silently after data arrive (the COMPare problem:
Goldacre et al. 2019, *Trials* 20:118).

The brief asked for "docs/68"; PR #73 already holds
`docs/68-PAYMENT-RECONCILIATION-AND-REVENUE.md`, so this protocol is 69.

Templates followed: SPIRIT 2013 for protocol items (Chan et al., *BMJ*
346:e7586) and the CONSORT 2010 extension to randomised pilot and
feasibility trials (Eldridge et al. 2016, *BMJ* 355:i5239). The rest of the
kit is in [docs/study/README.md](study/README.md).

## 1. Why a pilot, and what it can and cannot show

No learner, teacher or phone has measured the app yet (critic gap 4 in the
Dec 7 review). A pilot of 20 to 30 people cannot prove the app teaches: at
15 per arm it detects only a large effect (d ≈ 0.96, section 7). Its jobs:

1. **Feasibility.** Can we recruit, keep and measure Peruvian beginners for
   five weeks? (Progression criteria, section 9.)
2. **The measure.** Is the unaided pitch check reliable enough to be an
   outcome? Day 0 and day 1 give its test-retest ICC(2,1) and MDC95.
3. **An estimate with an interval** of the app's effect on unaided pitch
   accuracy, to size a full trial. The interval is the result; a p-value
   from 24 people decides nothing (Leon, Davis & Kraemer 2011, *J Psychiatr
   Res* 45:626, warn against powering a trial on a pilot's point estimate).

What it will not do: claim the app "works", compare it with a teacher or
another app, or say anything about children, trained singers or voice
health.

## 2. Design

Two-arm, parallel, randomised (1:1), assessor-blinded pilot.

| Day | What happens | Where |
| --- | --- | --- |
| −7 to −1 | Screening call, consent (Part A + Part B) | Phone/in person |
| 0 | Pitch check 1, unaccompanied song 1, questionnaire | In person, study phone |
| 1 | Pitch check 2 (retest), then randomisation is revealed | In person, study phone |
| 2 to 28 | App arm practises; waitlist arm lives as usual | Home, own phone |
| 28 | Pitch check 3 (primary), unaccompanied song 2 | In person, study phone |
| 29 to 35 | No study practice in either arm | Home |
| 35 | Pitch check 4 (retention), unaccompanied song 3 | In person, study phone |
| after 35 | Waitlist arm gets the same app access and guide | Home |

Randomisation happens **after** day 1, so neither baseline can be coloured
by knowing the arm. The pitch check is always done on the study's own phone
and wired earphones in a quiet room, never on the participant's phone: the
outcome must not change with the device, and devices differ between arms by
chance.

## 3. Participants

Adults (18 or older) living in Peru who want to sing better and have had
under 2 years of voice lessons. Excluded: a current voice disorder under
treatment, vocal fold surgery in the last 6 months, a hearing loss that makes
music hard to follow (self-report), professional musicians. Everyone signs
the consent form; minors are not recruited at all (DS 016-2024-JUS art. 22
would allow 14 to 17 with a comprehensible text, but a pilot does not need
them, and their changing voices would add noise). Recruitment: personal and
choir contacts, community centres and social posts, aiming at the subgroup
mix in [the subgroup list](study/subgroups.md), with at least a third aged
40 or over.

## 4. Arms

- **App.** Vocal Studio's guided path, 15 minutes a day, at least 5 days a
  week, on the participant's own phone, with the study's practice guide
  ("Prepara tu espacio": phone 15 to 20 cm away, wired earphones, volume at
  half or less, no singing over noise, stop on pain).
- **Waitlist control.** No study practice for 5 weeks, then the same access.
  Rationale and trade-off: a waitlist answers "app versus no app", the
  question a learner asks. It does not separate the app's feedback from
  simply singing more, and waitlisted people may expect nothing and improve
  less, which inflates effects (Cunningham et al. 2013, *BMC Med Res
  Methodol* 13:150). An active control (the same minutes of sing-along
  without the pitch display) isolates feedback but needs an app switch that
  does not exist yet. It is the comparator for the full trial if the pilot
  proceeds.

## 5. Outcomes

**Primary outcome.** Mean absolute note error, in cents, on the unaided pitch
check at day 28, adjusted for the mean of day 0 and day 1. Lower is better.
The check is the 3-minute "Chequeo de afinación" (thread 7), modelled on the
Seattle Singing Accuracy Protocol (Demorest et al. 2015, *Music Perception*
32:266): 10 single pitches (5 piano, 5 voice model) and 6 four-note patterns
within a fifth, no live feedback, items from a pool not used in the training
exercises. Each note keeps its raw signed and absolute cents; a note the
detector cannot read is stored as "not measured", not as an error of 0 or
of 600.

**Secondary outcomes.**

1. Share of check notes within 50 cents (the poor-pitch line of Pfordresher
   & Brown 2007, *Music Perception* 25:95) at day 28.
2. Retention: the same two measures at day 35, a week without practice.
3. Teacher ratings of an unaccompanied "Cumpleaños feliz" (days 0, 28, 35),
   rated blind to arm and day by two teachers on
   [the rubric](study/teacher-rating-rubric.es.md); their agreement as
   weighted kappa and ICC(2,1).
4. The same check re-scored offline with pYIN from the session's own WAV
   recording: if the app's detector and pYIN disagree on the effect, the app
   may be teaching people to please its own detector.
5. Reliability of the check: ICC(2,1) and MDC95 from days 0 and 1.

**Process and feasibility measures (never outcomes).** Recruitment rate,
retention to day 28 and 35, practice days per week (from a weekly self-report
and the app's own practice-day count, read off the participant's screen at
each session; the app sends no usage data), minutes, session completion.
Engagement says whether people used the app, not whether they learned.

**Safety.** At every session: any pain, hoarseness lasting over 2 weeks or
throat discomfort while singing (yes/no and a note). NIDCD guidance applies:
pain or persistent hoarseness means stop and see an ENT or a fonoaudiólogo.

## 6. Allocation and blinding

`qa/eval/randomise.mjs` makes the sequence: permuted blocks of 2 and 4,
stratified by baseline accuracy (mean of day 0 and day 1 above or below
50 cents). Its seed is drawn before the first screening call; only its
SHA-256 is committed (commit-reveal), and the seed is published with the
results, so anyone can check that no allocation was chosen by hand. Pablo
reveals one allocation at a time after each participant's day-1 check.
Participants and Pablo cannot be blind. The teachers who rate recordings
are: clips get random IDs and are rated in a shuffled order.

## 7. Sample size

20 to 30 adults; the target is 15 per arm (30). With 15 % attrition, 12 per
arm are analysable. For an ANCOVA with the baseline as covariate, alpha 0.05
two-sided, power 0.80 and an assumed baseline-to-day-28 correlation of 0.6,
the smallest standardised effect detectable is

d = (t₀.₉₇₅,₂₁ + t₀.₈₀,₂₁) × √(2 (1 − 0.6²) / 12) = 0.96,

about 38 cents if the between-person SD is 40 cents (an assumption: no
Peruvian beginner data exist; day 0 replaces it). With 10 per arm it is 1.06.
A full trial able to see d = 0.5 needs about 40 analysable per arm. The
validator recomputes d from these inputs, so the number cannot drift from
them.

## 8. Analysis

- **Primary:** ANCOVA of day-28 error on arm, baseline (mean of days 0
  and 1) and stratum, all randomised participants with a day-28 check (the
  estimand: the effect of being offered the app for 4 weeks, whatever the
  adherence; ICH E9(R1)). Report the adjusted difference in cents with its
  95 % interval, and the share of participants whose change exceeds MDC95.
- **Sensitivity:** multiple imputation for missing day-28 checks; per-protocol
  (≥ 3 practice days a week); pYIN-scored outcome.
- **Subgroups:** only descriptive, with the cell rule in
  [study/subgroups.md](study/subgroups.md); 30 people cannot test
  interactions.
- **Agreement:** `node qa/eval/agreement-stats.mjs` for ICC(2,1), MDC95 and
  weighted kappa, all with 95 % intervals.

## 9. Progression criteria (traffic light, set now)

Go to a full trial only if all are green; amber means fix and re-pilot.

| Criterion | Green | Amber | Red |
| --- | --- | --- | --- |
| Recruited within 6 weeks | ≥ 20 | 14–19 | < 14 |
| Retained to day 28 | ≥ 80 % | 65–79 % | < 65 % |
| Day-28 checks complete and scorable | ≥ 90 % | 75–89 % | < 75 % |
| Check reliability, ICC(2,1) lower bound | ≥ 0.6 | 0.4–0.59 | < 0.4 |
| App arm median practice days a week | ≥ 3 | 2 | < 2 |
| Practice-related voice problems | 0 | 1 | ≥ 2 (pause, fonoaudiólogo review) |

## 10. Consent, data and retention

Consent: [docs/study/consent-form.es.md](study/consent-form.es.md), Part A
and Part B, signed on paper or by electronic signature before day 0
(DS 016-2024-JUS art. 8: voice recordings are treated as sensitive, so
written consent). Counsel reviews it once before the first participant.
Recordings stay on an encrypted drive in Peru, with an encrypted backup on a
second drive kept elsewhere in Peru; nothing goes abroad unless the
participant ticks the optional box. Raw audio and the name-to-code key are
destroyed 365 days after the last day-35 session; a participant who
withdraws has their audio deleted within 10 working days (art. 69.3). The
recordings datasheet is [docs/study/datasheet-voice-recordings.md](study/datasheet-voice-recordings.md).

## 11. Stopping rules

A participant stops on pain, or on hoarseness lasting over 2 weeks, and is
referred. The study pauses if 2 or more participants report a practice-related
voice problem, until a fonoaudiólogo has reviewed the exercises involved.

## 12. Who does what

Pablo: recruitment, consent, sessions, data custody. Two voice teachers (at
least one Peruvian): blind ratings. A fonoaudiólogo: safety review. Agents:
the scripts, the validator and the analysis code, written before the data.

## Machine-checked protocol

```json pilot-protocol
{
  "id": "vocal-studio-pilot-1",
  "version": "1.0.0",
  "title": "Four weeks of Vocal Studio versus waitlist: unaided pitch accuracy in Peruvian adult beginners",
  "design": {
    "type": "parallel-group randomised pilot",
    "allocationRatio": "1:1",
    "randomisation": {
      "method": "permuted blocks of 2 and 4, stratified by baseline accuracy",
      "stratifier": "mean of day 0 and day 1 absolute note error above or below 50 cents",
      "concealment": "seed committed as SHA-256 before the first screening; allocation revealed one at a time after the day-1 check",
      "tool": "qa/eval/randomise.mjs"
    },
    "blinding": "outcome raters (teachers) blind to arm and day; participants and session lead not blind"
  },
  "population": {
    "nRange": [20, 30],
    "ageMin": 18,
    "inclusion": ["lives in Peru", "wants to improve singing", "under 2 years of voice lessons"],
    "exclusion": ["voice disorder under treatment", "vocal fold surgery in the last 6 months", "self-reported hearing loss that makes music hard to follow", "professional musician"]
  },
  "arms": [
    { "id": "app", "type": "intervention", "description": "Vocal Studio guided path, 15 min a day, at least 5 days a week, own phone, with the practice guide" },
    {
      "id": "waitlist",
      "type": "control",
      "control": "waitlist",
      "description": "no study practice until day 35, then the same access",
      "rationale": "answers app versus no app; does not isolate feedback from singing more and may inflate effects (Cunningham et al. 2013); an active sing-along control is planned for the full trial"
    }
  ],
  "schedule": {
    "pitchCheckDays": [0, 1, 28, 35],
    "baselineDays": [0, 1],
    "retestDay": 1,
    "randomiseAfterDay": 1,
    "trainingDays": [2, 28],
    "primaryDay": 28,
    "retentionFollowUpDay": 35,
    "setting": "study phone and wired earphones, quiet room, in person"
  },
  "primaryOutcome": {
    "name": "mean absolute note error on the unaided pitch check",
    "construct": "pitch-accuracy",
    "unit": "cents",
    "direction": "lower is better",
    "timepoint": 28,
    "instrument": "Chequeo de afinación (SSAP-modelled, no live feedback, items not used in training)",
    "analysis": "ANCOVA on arm, baseline (mean of day 0 and day 1) and stratum; adjusted difference with 95% CI"
  },
  "secondaryOutcomes": [
    { "name": "share of check notes within 50 cents", "construct": "pitch-accuracy", "timepoint": 28 },
    { "name": "mean absolute note error at retention", "construct": "pitch-accuracy-retention", "timepoint": 35 },
    { "name": "blinded teacher rating of an unaccompanied song", "construct": "singing-accuracy-rated", "timepoint": 28 },
    { "name": "pitch check re-scored offline with pYIN", "construct": "pitch-accuracy", "timepoint": 28 },
    { "name": "test-retest ICC(2,1) and MDC95 of the check", "construct": "measurement-reliability", "timepoint": 1 }
  ],
  "processMeasures": ["recruitment rate", "retention to day 28 and 35", "practice days per week", "practice minutes", "session completion"],
  "safety": ["pain while singing", "hoarseness lasting over 2 weeks", "throat discomfort"],
  "power": {
    "test": "ANCOVA, two-sided t, df = 2n - 3",
    "alpha": 0.05,
    "sides": 2,
    "power": 0.8,
    "baselineCorrelation": 0.6,
    "nPerArmRandomised": 15,
    "attrition": 0.15,
    "nPerArmAnalysable": 12,
    "mdesD": 0.96,
    "assumedSdCents": 40,
    "sdSource": "assumption; replaced by the day-0 SD before any full-trial calculation"
  },
  "reliability": { "statistic": "ICC(2,1) absolute agreement", "mdc": "MDC95 = 1.96 x sqrt(2) x sqrt(MSE)", "tool": "qa/eval/agreement-stats.mjs" },
  "consent": {
    "form": "docs/study/consent-form.es.md",
    "translation": "docs/study/consent-form.en.md",
    "version": "1.0.0",
    "parts": ["A", "B"],
    "written": true,
    "counselReview": "pending"
  },
  "dataRetention": {
    "rawAudioDaysAfterStudyEnd": 365,
    "linkKeyDaysAfterStudyEnd": 365,
    "optionalEvaluationKeepDays": 1095,
    "withdrawalDeletionWorkingDays": 10,
    "location": "encrypted drives in Peru; abroad only with the optional consent box",
    "datasheet": "docs/study/datasheet-voice-recordings.md"
  },
  "progressionCriteria": [
    { "criterion": "recruited within 6 weeks", "green": ">= 20", "red": "< 14" },
    { "criterion": "retained to day 28", "green": ">= 80%", "red": "< 65%" },
    { "criterion": "day-28 checks complete and scorable", "green": ">= 90%", "red": "< 75%" },
    { "criterion": "check reliability ICC(2,1) lower 95% bound", "green": ">= 0.6", "red": "< 0.4" },
    { "criterion": "app arm median practice days a week", "green": ">= 3", "red": "< 2" },
    { "criterion": "practice-related voice problems", "green": "0", "red": ">= 2" }
  ],
  "stoppingRules": ["participant: pain or hoarseness over 2 weeks, refer to ENT or fonoaudiologo", "study: 2 or more practice-related voice problems, pause for fonoaudiologo review"],
  "subgroups": "data/study/report-subgroups.v1.json",
  "amendments": [
    { "version": "1.0.0", "date": "2026-12-07", "reason": "registration", "sha256": "1df78b140154225cd7e61ed658ef3f02592c46747a4e6914bfecf08fba9f4fa0" }
  ]
}
```
