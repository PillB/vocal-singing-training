# Study and consent kit

**Version 1.0.0** · 7 December 2026 · thread "Write the study and consent kit"
(plan: thread 1 of the Dec 7 review). Closes the agent half of critic gap 4
(no learner, teacher or phone has measured the app) and the completeness
critic's recording governance, labelling guide and fairness subgroups.

Everything here was written **before** any session or recording, and the
commits prove it. People still have to do the parts no agent can.

## What is in the kit

| For | Document | Checked by |
| --- | --- | --- |
| Pablo, this week | [Wave 0 usability protocol](wave0-usability-protocol.md) and [session sheet](wave0-session-sheet.md) | `qa/eval/usability-sheets.mjs`, `tests/node/usability-sheets.test.mjs` |
| Participants, counsel | [Consent form (signed, Spanish)](consent-form.es.md), [English reference](consent-form.en.md) | `tests/node/study-kit.test.mjs` (versions, boxes, deadlines agree) |
| Counsel, Pablo | [Datasheet for the voice recordings](datasheet-voice-recordings.md) (Gebru et al. 2021) | `tests/node/study-kit.test.mjs` (retention numbers agree with the protocol) |
| Everyone | [Pilot protocol, docs/69](../69-PILOT-PROTOCOL.md) | `qa/eval/pilot-protocol.mjs`, `tests/node/pilot-protocol.test.mjs` |
| Teachers | [Rating rubric (Spanish)](teacher-rating-rubric.es.md) | — |
| Pablo, analysts | [Labelling guide](labelling-guide.md): who labels, blinding, how two labellers are compared | `qa/eval/agreement-stats.mjs` |
| Every report | [Subgroup list](subgroups.md), [data](../../data/study/report-subgroups.v1.json) | `qa/eval/subgroups.mjs`, `tests/node/subgroups.test.mjs` |
| Pablo, trial integrity | Allocation sequence with commit-reveal | `qa/eval/randomise.mjs`, `tests/node/randomise.test.mjs` |
| Anyone | [First outside check of a scorer: PESnQ](pesnq-check.md) | `qa/eval/pesnq-check.mjs`, `tests/node/pesnq-check.test.mjs` |
| Reviewers | [Red-team and legibility record, round 1](red-team-2026-12-07.md) | `qa/eval/mutate-study.mjs` (ST1-ST56) |

Every checker has negative controls (a planted engagement primary, a missing
power calculation, a sheet with a phone number, a clip count posing as
people, an MSE/MSW swap in ICC(2,1), …), and `qa/eval/mutate-study.mjs` plants
each defect in the code and requires the tests to turn red
(`tests/node/study-kit-mutants.test.mjs` runs that set in CI).

## First result: the app's score against expert judges

On the public PESnQ data, the app's pitch score did not rank 20 singers the
way 5 expert judges did: r = -0.01 (95 % CI -0.45 to 0.43), while the judges
agreed with each other at r = 0.82. By the rule fixed before the run, that is
**below one judge**. The cause: the singers sang unaccompanied, each in their
own key, and the app's absolute target counts a whole phrase sung in tune in
another key as wrong. With each singer's key removed (post hoc, so a
hypothesis only) the same game reached r = 0.86 (0.67 to 0.94). The pilot's
unaccompanied songs will test that hypothesis, with the key-removed score
named as the comparison now, before any clip exists
([labelling guide](labelling-guide.md)). Details:
[pesnq-check.md](pesnq-check.md).

## Order of work

1. **The consent form is approved and switched off while testing** (Pablo,
   7 December 2026). Wave 0 runs on a spoken OK and anonymous sheets, with no
   audio or screen recorded. The switch, `consent.status` in the
   [wave 0 protocol](wave0-usability-protocol.md)'s block, must be turned on,
   and the form's status line changed to match, before anyone is recorded and
   before the pilot. Counsel's read of the form and the datasheet (marked
   *pending* in docs/69) is still recommended before that.
2. **Wave 0** (Pablo, about 4 hours): 5 sessions, sheets committed to
   `qa/usability/<date>/`. The pilot waits on its decision rule.
3. **Pilot prerequisites:** the unaided pitch check (thread 7) merged; the
   study phone and recorder chosen; the database registered (art. 42); a
   third person draws the seed and commits its hash
   (`node qa/eval/randomise.mjs --new-seed`, then `--commit`); two teachers
   and a fonoaudiólogo recruited.
4. **Pilot** (five weeks a participant), then ratings, then analysis by the
   scripts already in the repository.

## What an expert would still object to (and what we did)

- *"A pilot of 30 cannot show efficacy."* Agreed: the protocol says so,
  makes feasibility and the measure's reliability the jobs, and reports an
  interval, not a verdict.
- *"A waitlist control inflates effects."* Stated in the protocol, with the
  active control kept for the full trial.
- *"The app's own detector scores the outcome."* The check is re-scored
  offline with pYIN, and teachers rate a song blind.
- *"The founder runs the sessions."* Unavoidable at this size; the seed is
  held by a third person, raters are blind, and the analysis code is
  committed before the data.
- *"Acquaintances are kind."* The wave 0 script says the app is under test,
  not them; a stranger as moderator is better and is recommended for wave 1.
- *"Voice is biometric."* The kit treats it as sensitive: written consent,
  no cloud by default, codes, deletion deadlines inside the law's.

Not legal advice: the Peruvian articles cited (Ley 29733 and its regulation,
DS 016-2024-JUS, in force since 31 March 2025) were read from the published
text on 7 December 2026; counsel's review decides.
