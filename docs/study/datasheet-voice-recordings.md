# Datasheet: Vocal Studio pilot voice recordings

**Version: 1.0.0** · 7 December 2026 · Template filled in before collection;
the parts marked *[after collection]* are completed when the data exist.

Format: Gebru, Morgenstern, Vecchione, Wortman Vaughan, Wallach, Daumé III &
Crawford, "Datasheets for Datasets", *Communications of the ACM* 64(12):86-92
(2021). Every question of the paper's seven sections is answered or marked
not applicable with a reason. The governing documents are the
[consent form](consent-form.es.md) and the
[pilot protocol](../69-PILOT-PROTOCOL.md); where this sheet and the consent
form differ, the consent form holds. `tests/node/study-kit.test.mjs` fails if
the retention numbers here drift from the protocol's.

## Motivation

- **Purpose.** To measure whether Vocal Studio improves unaided pitch accuracy
  in Peruvian adult beginners (pilot Part B), and how noisy homes affect its
  scoring (Part C). The gap it fills: every pitch number the project has comes
  from clean adult studio recordings (Vocadito; MIR-1K-style sets), none from
  the learners the app is for, on a phone, in Spanish.
- **Created by.** The study lead named in the consent form, section 1.
  Recordings are made in person by the study lead.
- **Funded by.** The study lead, privately. No grant, sponsor or third-party
  interest. *[after collection: confirm]*

## Composition

- **Instances.** One WAV file per task per session: per participant, per
  session day (0, 1, 28, 35), one pitch-check file (16 short items) and one
  unaccompanied "Cumpleaños feliz". Part C adds one room recording per home
  (2 minutes of silence plus one sung scale). Each instance has a sidecar JSON
  with its code, day, task, device, gain and the app's per-note cents.
- **How many.** At most 30 participants x 4 sessions x 2 files = 240 files
  (about 2 hours of audio), plus up to 5 Part C homes. *[after collection: the
  actual count]*
- **Sample or all.** A sample: volunteers from personal, choir and community
  contacts in Peru, not a random sample of Peruvian adults. Expect more
  women, more urban Lima, more motivated people than the population.
- **Each instance contains.** Mono 48 kHz 24-bit PCM from the study phone's
  microphone with automatic gain, noise suppression and echo cancellation
  off where the browser allows, recorded at 15 to 20 cm. Sidecar fields:
  `code`, `day`, `task`, `item_ids`, `device`, `browser`, `os`, `snr_db`,
  `app_cents` (per note, signed, null when not measured), `bystander_cut`
  (seconds removed), `notes`.
- **Labels.** Two blinded teacher ratings per song file
  ([rubric](teacher-rating-rubric.es.md), [labelling guide](labelling-guide.md)):
  pitch accuracy 1-5, rhythm 1-5, usable yes/no with reasons, vocal-strain
  flag. Pitch-check notes carry the app's cents and, offline, pYIN's.
- **Missing information.** A note the detector could not read is stored as
  null ("not measured"), never as 0 or as a large error. Missing sessions are
  recorded as missing with a reason (withdrawn, illness, no-show).
- **Relationships.** Files share a participant code across sessions; the
  pitch check items share IDs across people.
- **Recommended splits.** Any model or threshold tuned on these files must be
  evaluated on held-out *participants*, never held-out files of the same
  person (two files of one voice are not independent).
- **Errors, noise, redundancy.** Room noise varies by session; each file has
  an SNR measured from its 1 s silent lead-in (active speech level, ITU-T
  P.56). The app's cents carry its detector's error; pYIN's carry pYIN's.
- **Self-contained.** Yes. No external links; the app version (commit SHA)
  used at each session is in the sidecar.
- **Confidential data.** Voice recordings are personal data and treated as
  sensitive (DS 016-2024-JUS arts. 2.6 and 8). Self-reported discomfort is
  health-adjacent.
- **Offensive content.** Not expected (sung notes and a children's birthday
  song). Spoken remarks between items are trimmed.
- **Subpopulations.** Sex (self-reported), age band, phone tier, browser
  family and SNR class, per [the subgroup list](subgroups.md). *[after
  collection: the distribution table, with cells under 10 people merged as
  the list says]*
- **Identifying individuals.** Yes, from the voice itself; not from the file
  names (codes only). The key from code to name is held separately.
- **Sensitive data.** Voice (see above); health-adjacent self-reports. No
  ethnicity, religion, politics, finances or exact age.

## Collection process

- **Acquisition.** Directly from participants, in person, on one study phone
  with wired earphones in a quiet room, running the app's pitch check while a
  second recorder keeps the WAV. Nothing is gathered from participants'
  own phones; their in-app takes stay on their phones.
- **Mechanisms and validation.** The study phone and recorder are the same
  for everyone; a 1 kHz tone at a fixed level is recorded at the start of each
  day to check the chain. *[after collection: models and firmware]*
- **Sampling strategy.** Convenience sample with quotas: at least a third aged
  40 or over, both sexes, at least 3 entry-tier Android phones among
  participants' own devices (for the practice, not the recordings).
- **Who collected, and compensation.** The study lead. Participants receive
  free Pro access and a fixed payment per session attended, the same for
  everyone and not tied to results (consent section 10). Teachers are paid
  per rated hour.
- **Timeframe.** Planned for early 2027, five weeks per participant.
  *[after collection: actual dates]*
- **Ethical review.** Not legally required in Peru for non-clinical
  educational research of this kind as far as the agents could establish;
  counsel confirms. If results go to a journal, approval from a research
  ethics committee (CEI) is obtained before the first session.
- **Collected from the individuals directly.** Yes.
- **Notified.** Yes, by the consent form, read with the study lead.
- **Consent.** Written, by box (consent form section 13): Part A (1), Part B
  recording (2), teacher listening (3), processing outside Peru (4, optional),
  keeping up to 3 years for accuracy checks (5, optional), Part C at home (6,
  optional), age 18 or over (7).
- **Revoking consent.** Any time, by the contact in the consent form; audio
  and the key-sheet line deleted within 10 working days (DS 016-2024-JUS
  art. 69.3); group results already published stay, anonymous.
- **Impact analysis.** A short data-protection impact assessment
  (art. 40, optional but advised for sensitive data) is part of counsel's
  review: risks are a leaked recording (mitigated by encryption, codes and no
  cloud by default) and a bystander's voice (mitigated by section 7 of the
  consent form).

## Preprocessing, cleaning, labelling

- **Done.** Trimming of speech between items; removal of any stretch with
  another person's voice (`bystander_cut` records how much); deletion of any
  file with a child's voice; loudness is *not* normalised in the stored file
  (normalisation, when needed, is done in analysis).
- **Raw data kept.** The trimmed WAV is the raw file; nothing is denoised or
  resampled in storage. Untrimmed originals are deleted after trimming.
- **Software.** `qa/eval/agreement-stats.mjs` (agreement), the app's
  detector at the recorded commit, pYIN (librosa, version recorded) for the
  offline re-score.

## Uses

- **Used so far.** None (not yet collected).
- **Repository of uses.** Every analysis lands in this repository with its
  commit; results are reported per [the subgroup list](subgroups.md).
- **Other uses.** With box 5 only: checking later versions of the app's pitch
  detector and noise handling against the same recordings, for up to 3 years.
- **Composition risks for future use.** Peruvian Spanish-speaking adult
  beginners only, one phone model, quiet rooms (except Part C): results do
  not transfer to children, trained singers, other phones or noisy rooms.
- **Must not be used for.** Identifying or verifying speakers; training any
  voice-cloning or speech-synthesis model; diagnosing voice disorders;
  grading or selecting people; anything outside the consent boxes ticked.

## Distribution

- **Shared with third parties.** No. The recordings are never published.
  Numbers derived from them are published as group results.
- **How.** Not applicable.
- **When.** Not applicable.
- **Licence / terms of use.** None granted; all rights stay with participants
  under their consent.
- **Third-party IP restrictions.** None expected: participants sing a
  traditional melody without accompaniment, and the recordings are never
  published or performed.
- **Export controls.** None known. Transfer outside Peru only with box 4 and
  communication to the authority (art. 21.2).

## Maintenance

- **Maintainer.** The study lead (consent form, section 1).
- **Contact.** As in the consent form.
- **Erratum.** Corrections are logged in the "Amendments" table below.
- **Updates.** Files are deleted on withdrawal (within 10 working days) and
  at the end of retention; additions only within the consented study.
- **Retention limits.** Raw audio and the name-to-code key are destroyed 365
  days after the study ends; files with box 5 are kept up to 1095 days (3
  years) after the study ends, then destroyed. A deletion log (code, date,
  reason, who) is kept without names.
- **Older versions.** Not kept: a deleted file is deleted from both drives.
- **Contributions.** Not accepted from outside the study.

## Amendments

| Date | Version | Change | Why |
| --- | --- | --- | --- |
| 2026-12-07 | 1.0.0 | Created before collection | Pilot registration |

```json datasheet
{
  "version": "1.0.0",
  "rawAudioDaysAfterStudyEnd": 365,
  "linkKeyDaysAfterStudyEnd": 365,
  "optionalEvaluationKeepDays": 1095,
  "withdrawalDeletionWorkingDays": 10,
  "consentBoxes": 7,
  "ageMin": 18
}
```
