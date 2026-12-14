# Noise, rooms and the app's own piano: benchmark plan of record

Status 2026-12-07: **pre-registration**. Written and committed before any
test-fold number exists, so that the go/no-go rules below cannot be fitted to
the results. The criteria are also in machine-readable form in
[`noise-arms.v1.json`](noise-arms.v1.json); a test fails if a verdict there
disagrees with the report it cites. Results, when they exist, go in the model
card ([PITCH-DETECTOR-MODEL-CARD.md](PITCH-DETECTOR-MODEL-CARD.md), "Real
noise, rooms and piano") and in `docs/eval/noise-benchmark.json`.

Builds on #71 (the real-singing benchmark) and #77 (the detector's noise,
octave-down and lag fixes). Closes the measurement half of critic gap 8 and
gap 19 (all pitch evidence came from one clean adult dataset whose labels
pYIN seeded), and gives the DeepMind lens its frozen, singer-split test set.

## 1. What is measured, for whom, and what wrong looks like

**Population.** Mostly untrained Spanish-speaking adults in Lima, singing
into a phone or laptop microphone at home: a television, family voices, a
street, a kitchen, a bus, a small reverberant room, sometimes a Bluetooth
headset, and in accompaniment modes the app's own piano coming out of the
same phone's speaker.

**Risk.** A learner is told a wrong note is right or a right note is wrong
(a confident error), or the app goes silent and nothing says why
(abstention). The first teaches the wrong thing; the second only wastes the
take. In accompaniment loops the piano itself can earn the credit (the
audit's probe: 62 % of notes mis-scored at equal level).

**Wrong behaviour the benchmark must be able to see** (each has a planted
positive control in section 6):

- answering on a babble or a television's voice as if it were the learner;
- locking onto the app's piano, or a second singer, instead of the learner;
- a room or a phone's band making the detector name an octave or a wrong note;
- a denoiser that helps steady noise but bends or fades a held sung vowel.

## 2. Data, licences and folds

| Source | What is used | Licence | Why |
| --- | --- | --- | --- |
| Vocadito (Bittner et al. 2021) | all 40 recordings, F0 and both annotators' notes | CC BY 4.0 | the human-labelled singing the benchmark already has |
| VocalSet (Wilkins et al. 2018) | 9 female singers: arpeggios, scales, long tones (straight and vibrato) | CC BY 4.0 | high voices: Vocadito has no frame at or above 640 Hz |
| DEMAND (Thiemann et al. 2013) | living room, kitchen, street traffic, bus, channel 1 at 48 kHz | CC BY 4.0 | real recorded ambient noise |
| FSD50K eval (Fonseca et al. 2022) | household and street events, **only clips licensed CC0 or CC BY** | per clip | dogs, dishes, frying, doors, horns, motorbikes, drills |
| MUSAN (Snyder et al. 2015) | LibriVox speech (Spanish and English), CC BY music with and without vocals | public domain, CC BY | television and radio stand-ins, babble |
| BUT ReverbDB (Szöke et al. 2019) | room impulse responses of a hotel room, two offices, a meeting room | CC BY 4.0 | real rooms |
| the app's own piano | `js/piano.js` playNote, rendered as in `qa/eval/piano-bleed.mjs` | this repository | the interferer the app itself makes |

No share-alike, no-derivatives or non-commercial file is used; the
non-commercial sets the audit named (WHAM!, ESC-50, lars76's benchmark data)
are excluded. `qa/eval/corpus/select-corpus.py` holds the rules that chose
every file (salted-hash order, alternately into the two folds, never by
ear); `qa/eval/corpus/noise-corpus.v1.json` pins each one by SHA-256.

**Why a manifest and not the audio.** The brief asked to commit a pinned,
hashed subset of a few hundred MB. This repository is the public GitHub
Pages site: every committed byte is served, cloned by every contributor and
kept forever in history (Pages warns at a 1 GB site). An MLOps reviewer would
reject audio in a web app's git history. What is committed instead is the
manifest (source URL, archive member, its SHA-256, the crop, the fold, the
licence and attribution) and `qa/eval/corpus/fetch-corpus.mjs`, which builds
the same bytes from the original archives: zip members by HTTP byte range
(DEMAND, FSD50K, VocalSet), the two tar.gz archives streamed once (MUSAN
11 GB, BUT 9.3 GB), and fails on any hash mismatch. CI caches the built
subset. *Trade-off:* a cache miss in CI streams about 20 GB; if that proves
slow or the hosts move, the same subset can be mirrored as a release asset
with the same hashes (a decision for the owner: it redistributes third-party
audio under their licences, with the attributions the manifest carries).

**Folds by singer, frozen.** Calibration and test folds are split by
singer, never by track (`qa/eval/corpus/folds.v1.json`): Vocadito's 29
singers ordered by their mean pitch and assigned alternately within each
neighbouring pair by a salted hash, so both folds span low and high voices;
VocalSet's 9 female singers alternately. Noise is split too: different
FSD50K and MUSAN files, and different halves of each DEMAND recording, feed
each fold, so a threshold chosen on calibration noise is tested on unheard
noise. Anything tuned (arm settings, the provisional room bands) is chosen
on the calibration fold only; every verdict is read on the test fold. The
fold file is hashed in a test: a change to it is visible in review.

**Labels pYIN did not seed.** Vocadito's F0 started from pYIN in Tony
(gap 19). Two things reduce that dependence here: note-level scores against
Vocadito's two annotators' note pitches (annotator 2 gives a human ceiling
at 15 and 45 cents), and VocalSet, which has no F0 labels, scored against a
*silver* reference: frames where CREPE full (Viterbi) and pYIN, run on the
clean recording, agree within 20 cents, their geometric mean. Neither the
shipped detector nor any arm under test makes those labels. *Trade-off:*
agreement keeps the easier frames, so VocalSet rows measure how noise moves
the detector away from what the clean voice is, not absolute accuracy on
hard frames.

## 3. Conditions

All levels are set by an **active-level SNR**: ITU-T P.56 method B active
level of the voice minus that of the interferer (for steady noise the active
level is its RMS). Grid: −5, 0, 5, 10, 15, 20, 25 and 30 dB.

| Family | Built from | Interferer pitch known? |
| --- | --- | --- |
| positive control | white and pink noise, **the Dec 6 definition** (SNR against the RMS of the annotated voiced frames, `addNoise` unchanged) at 20, 10, 0 dB | no |
| living room, kitchen, traffic, bus | DEMAND | no |
| household events, street events | FSD50K clips laid end to end with 0.5-3 s gaps | no |
| television: speech | one MUSAN talker | no |
| babble | four MUSAN talkers summed (two Spanish, two English) | no |
| television: music with singing / instrumental | MUSAN music | no |
| second singer | another Vocadito singer of the same fold | yes (their F0 labels) |
| piano, single notes | the app's piano note (1.2 s) at each sung note's onset, in unison, an octave below, an octave above and 2 semitones above | yes |
| piano, loop | the app's piano sustaining every sung note for the whole note, same intervals | yes |
| rooms | voice convolved with a BUT room response (direct path aligned to zero lag), then living-room noise at 10 dB | no |
| phone band | (a) 2nd-order high-pass at 150 Hz (a phone's MEMS mic), (b) a Bluetooth headset at 16 kHz (50-7000 Hz), (c) at 8 kHz (300-3400 Hz), each clean and at 10 dB living room | no |
| high voices | VocalSet, clean and with the living room, babble and piano families | piano only |

Piano levels: −10, −5, 0, 5, 10, 15 and 20 dB voice-to-piano (−10 is the
piano 10 dB louder than the learner, a phone's speaker at full volume beside
its mic). The piano is played through the phone-speaker model (250 Hz
high-pass) as in `piano-bleed.mjs`, and also through a room response.

## 4. Metrics

Kept from #71: RPA, RCA, VR, VFA, OA, wrong-note share of answered frames,
octave rates, median error, the game's verdict. Added:

- **Note error at the app's 15 and 45 cent tolerances** (the pitch game's
  "perfect", and the pitch zone's hold band, `js/practice-modes.js` tol 45).
  A note is an annotator-1 note of 100 ms or more, its first and last 50 ms
  trimmed. Its estimate is the median of the live readings inside it, its
  reference the median annotated F0 over the same frames. A note with a
  reading on under half its frames is *not measured*. Reported: share of
  notes within 15 c and within 45 c (of all notes, a not-measured note a
  miss), the not-measured share, and the wrong share among measured notes.
  Ceiling: annotator 2's note pitch against annotator 1's, same tolerances.
- **Risk-coverage** (Geifman & El-Yaniv 2017): voiced frames ordered by the
  engine's own clarity; at each coverage, the share answered wrong (50 c or
  more). Reported as the curve's area (AURC) and the risk at 50, 80 and
  95 % coverage. A detector whose confidence means something has a falling
  curve; a flat one means clarity does not separate right from wrong here.
- **Lock-to-interferer** (second singer, piano): of the frames the detector
  answers, the share within 50 c of the interferer's pitch and 50 c or more
  from the learner's; and, on frames where the learner is silent, the share
  answered at the interferer's pitch (*silent credit*). Unison piano rows
  report silent credit only: on sung frames the two cannot be told apart.
  Also measured *through the mode*: what the trill scale's gate (the
  shortest bleed guard, `refBlank`) credits, as in `piano-bleed.mjs`.
- **Intervals**: percentile bootstrap over **singers** (all of a singer's
  recordings resampled together), 2000 resamples, seed 7; paired for every
  arm-minus-shipped difference. A recording-level bootstrap (as in #71)
  treats two takes of one singer as independent and is too narrow.

## 5. Gate integrity

- **The gate file comes from the base branch.** On a pull request the
  workflow reads `docs/eval/pitch-benchmark-vocadito.json` and
  `docs/eval/noise-benchmark.json` with `git show origin/<base>:...`, not
  from the PR's own tree.
- **A PR that edits both the detector and a gate file fails**
  (`qa/eval/gate-guard.mjs`). Detector: `js/pitch-visualizer.js`,
  `js/practice-engine.js`, `js/practice-modes.js`. Gate: the two reports,
  `docs/eval/noise-arms.v1.json`, `qa/eval/pitch-metrics.mjs` (it holds the
  tolerances). An intended change lands in two PRs: the detector, gated
  against the old report; then the re-measured report with its reason.
  *Limit, stated:* this makes self-re-baselining a visible two-step act; it
  does not stop an author who edits the workflow itself. That needs a
  CODEOWNERS rule on `docs/eval/` and `.github/` with required review, which
  is the repository owner's setting.
- **Reproducibility.** `qa/eval/requirements-baselines.txt` pins every
  Python package with hashes; re-running pYIN from it must reproduce the
  committed pYIN RPA within 0.1 point (`qa/eval/repro-check.mjs`, a manual
  and weekly job).

## 6. Positive controls (the benchmark must see a planted defect)

Run with the data, nightly; a control that fails to move fails the run.

1. White and pink at the Dec 6 definition reproduce the committed #77 rows
   (RPA within 0.5 point at 20, 10, 0 dB).
2. `MIN_CLARITY` 0.55 → 0.3: the babble rows' answered-frame wrong share or
   VFA moves outside the shipped rows' 95 % intervals.
3. The trill's bleed guard removed (`refBlank` 0): lock-to-interferer
   credited through the mode rises above the shipped row's interval.

Offline, in `tests/node/noise-benchmark.test.mjs` (no corpus needed), each
metric and mixer has a hand-built case and a mutant in `qa/mutate.mjs`.

## 7. Arms and pre-registered go / no-go

Every arm is judged on the **test fold**, paired against the shipped
detector on the same mixtures, with singer-clustered intervals. A "go"
means *a browser prototype may be built behind a flag* (noise plan step 13),
never that the arm scores learners: that waits for the real-room check.
Until an arm has a "go", `tests/node/noise-arms.test.mjs` fails if its
package, wasm or model file, or a truthy `noiseSuppression`,
`autoGainControl`, `echoCancellation` or `voiceIsolation` in the scoring
path, appears in the shipped app.

| Arm | Kind | Run as |
| --- | --- | --- |
| GTCRN (`@sapphi-red/web-noise-suppressor` 0.4.2) | denoiser, 48 kHz | its AudioWorklet in Chromium's OfflineAudioContext |
| Speex preprocess (same package) | denoiser | same |
| RNNoise 0.2 (`@jitsi/rnnoise-wasm` 0.2.1) | denoiser, 48 kHz | its wasm, 480-sample frames |
| webrtcaec3.js 0.3.0 | echo canceller, the piano as reference | its wasm, piano families only |
| Chrome's noise suppression | denoiser, pitch only | `getUserMedia` with a fake capture file in Chromium, NS on, AEC and AGC off |
| SwiftF0 0.3.0 | second tracker | its ONNX model |
| PESTO 2.0.1 | second tracker | its PyTorch checkpoint |

Each denoiser's own delay is measured by cross-correlation on clean input
and compensated before scoring; the delay itself is a criterion.

**Denoisers and Chrome NS** (pre-processing before the shipped detector):

- D1 *clean, no harm*: note accuracy at 45 c, paired difference, 95 % lower
  bound ≥ −1.0 point; median error upper bound ≤ +2 c; game verdict lower
  bound ≥ −2 points.
- D2 *noise, a real gain*: real-noise families pooled at 0, 5 and 10 dB,
  note accuracy at 45 c: point ≥ +3 points and the lower bound of a
  Bonferroni-adjusted interval (99.3 %, seven arms) above 0.
- D3 *no new confident errors*: wrong share of measured notes, pooled,
  upper bound ≤ +1 point; and no single family whose lower bound exceeds
  +2 points.
- D4 *high voices*: VocalSet note accuracy at 45 c lower bound ≥ −2 points.
- D5 *cost*: added delay ≤ 40 ms; real-time factor ≤ 0.25 on the CI machine.
- D6 *licence*: compatible with a public static site (MIT, BSD, Apache; an
  LGPL component only with its source and a way to replace it shipped).

**Echo canceller** (piano families): E1 lock-to-interferer at 0 dB falls by
at least half, upper bound below 0; E2 voice not faded: note accuracy at
45 c with the piano in unison at +10 dB, lower bound ≥ −2 points, and VR on
notes of 1 s or more, lower bound ≥ −2 points; E3 = D1 on clean; D5, D6.

**Second trackers**, judged two ways; an arm passes if either way passes:

- *Instead of the shipped detector*: T1 clean note accuracy at 45 c lower
  bound ≥ −1 point; T2 = D2; T3 lock-to-interferer (second singer, piano at
  0 dB) upper bound ≤ 0; T4 = D4; D5 (its look-ahead counts as delay: over
  40 ms fails the live use); D6.
- *As a second opinion after each note* (score the note only when both
  agree within 45 c, else "no medido"): S1 wrong share of measured notes at
  0-10 dB pooled, upper bound < 0; S2 clean coverage loss, lower bound
  ≥ −3 points; D6. Delay does not count here (after the note).

The thresholds (1, 2, 3 points, 40 ms) are judgement, stated: an expert
might set them elsewhere, but not after seeing the results.

## 8. Provisional bands for a later room check

From the calibration fold, pooled real families, the active SNR at which
note accuracy at 45 c falls 5 points under clean (**amber** below it) and
the one where it falls 20 points or the wrong share of measured notes passes
5 % (**red** below it: "no medido"). Reported again on the test fold with
intervals, in `docs/eval/noise-bands.v1.json`, marked provisional: they come
from mixtures, not rooms, and wait for Pablo's phones and 3-5 consented Lima
homes under the study kit's bystander rule.

## 9. Routes compared, and what an expert would reject

- *Synthetic noise only (as #71).* Rejected: white and pink are stationary
  and unpitched; the failures learners meet (a voice, a piano) are pitched.
- *lars76's pitch-benchmark data.* Its method is right (background × room ×
  mic) but its data is CC BY-NC-SA: excluded from CI, its method used.
- *Committing the audio.* Rejected above (public Pages repository).
- *Recording-level intervals.* Rejected: Vocadito has 29 singers in 40
  recordings; singer clusters are the unit.
- *Tuning on the whole set.* Rejected: #71 and #77 tuned and measured on
  the same 40 recordings; this adds a frozen singer-split test fold.
- *Running the arms in Python re-implementations.* Rejected where the
  browser code exists: GTCRN, Speex and RNNoise run as their shipped wasm,
  Chrome NS as Chrome itself, so the verdict is about what would ship.
- *SNR against voiced frames for real noise.* Kept only for the positive
  control (comparability with #77); P.56 active level is the standard for
  speech-like signals and does not reward a noise clip's silent stretches.

## 10. What this cannot show

Mixtures are not rooms: no Lombard effect (people sing louder in noise), no
phone's own processing, no real speaker-to-mic path for the piano. Vocadito
and VocalSet are not Lima learners. No child voice. VocalSet's silver labels
favour easy frames: a frame the two trackers dispute is not scored, and
those are the hard ones. Its silver notes are cut where the pitch,
smoothed over 200 ms, moves more than 60 c: a vibrato of +-100 c at 6.5 Hz
stays one note (tested), a slower or wider one can become two, so a high
voice's note count is not a count of sung notes. The eight BUT rooms are halls and offices (RT60
1.0-1.65 s), more reverberant than a furnished bedroom or living room, so
the room rows lean pessimistic. The arms run in Node (Chrome NS in
headless Chromium), not on a phone, so their delay and cost are a desktop's.
Note scores measure whether the detector follows the voice, not whether a
learner hears the verdict as fair. These wait for the device lab, the
consented homes and the study kit's pilot.

## 11. Amendment, 2026-12-07, before any full run

Written after the Dec 6 control was reproduced (control 1 below) and before
any family, high-voice or arm result was seen. Each line fixes a detail
the sections above left open; none loosens a criterion.

- **Silver labels are made in JavaScript, from the trackers' raw outputs.**
  `qa/eval/corpus/vocalset-trackers.py` runs CREPE full (Viterbi) and pYIN
  once on the clean VocalSet clips (10 ms grid) and the outputs are
  committed (`qa/eval/corpus/vocalset-trackers.v1.json`, under 1 MB);
  `noise-metrics.mjs` `silverLabels` and `silverNotes` make the labels,
  unit-tested and mutated like every other metric. A frame is labelled when
  both trackers are voiced (CREPE periodicity 0.21 or more, as
  `baselines.py`) and agree within 20 cents, or both are unvoiced (label 0);
  a disputed frame is not scored at all.
- **Silver notes:** runs of labelled voiced frames whose pitch, averaged
  over 200 ms (one vibrato cycle at 5 Hz, so vibrato does not split a note),
  stays within 60 cents of the run's median; at least 0.15 s; a gap over
  50 ms ends a note; the note's pitch is the median of its labels.
- **High-voice conditions:** VocalSet clean; living room and babble at 0, 10
  and 20 dB; piano single notes in unison and an octave below, and the
  unison loop, at 0 and 10 dB. `high.noteAcc45` in D4 is the clean row.
- **Control 1** passed before this amendment: the six white and pink rows
  reproduce #77's committed RPA to five decimals (212 s, one core).
- **Control 2** is judged on the test fold at babble 0, 5 and 10 dB: every
  one of the three rows must move (gross or VFA above the shipped row's
  95 % interval).
- **Control 3** is judged at the loudest piano (−10 dB voice-to-piano), the
  piano 2 semitones above the learner (so any credit is the piano's), on
  each fold; also run, and reported, at 0 dB.
- **Nightly gate:** a shipped row falls more than 1 point from the
  committed report's (note accuracy at 45 c or RPA down; wrong notes,
  lock-to-interferer or the mode's credit to the piano up) on either fold.
- **Run cost.** Live frames at every second annotation (stride 2) for all
  conditions, as #77's noise rows; 2000 singer-bootstrap resamples.

## 12. Amendment, 2026-12-07: how the arms run

Written after a two-singer smoke run of the denoisers and AEC3, used only
to check that the code ran, and before any arm was run on the test fold.

- **Worklets in Node, checked against Chromium.** GTCRN and Speex run as the
  package's own AudioWorklet processor files, imported in Node with the
  three names an AudioWorkletGlobalScope gives them and fed 128-sample
  quanta (`qa/eval/arms/runtime.mjs`). On six seconds of a Vocadito
  recording with noise, the output is identical, sample for sample, to the
  same processor in Chromium's OfflineAudioContext
  (`qa/eval/arms/worklet-parity.mjs`: largest difference 0 for both). This
  replaces the planned OfflineAudioContext runs: same bytes, faster and
  reproducible. RNNoise 0.2 is Jitsi's synchronous build (its README: the
  sync build is RNNoise 0.2), AEC3 is webrtcaec3.js; both are wasm in Node.
  Packages are fetched with `npm pack` and refused unless their sha512
  matches the registry's.
- **Rate and delay.** Every transform runs at 48 kHz (GTCRN takes 16 or
  48 kHz only). Its delay is the cross-correlation lag between the clean
  recording and its output, the median over the test fold's clean
  recordings, compensated by that one constant for every mixture.
- **Jobs.** Denoisers and Chrome NS: clean, each real family at 0, 5 and
  10 dB (pooled for D2 and D3, per family for D3's worst family), VocalSet
  clean (D4). AEC3: clean (E3), every piano family (single and loop, four
  intervals) at 0 dB (E1, `piano0`), the unison single note and loop at
  +10 dB (E2, `pianoUnison10`); its reference is the piano as the app
  plays it, before the phone speaker.
- **Second trackers.** Each runs on the 16 kHz mixture; its estimate at an
  annotation is its frame nearest that time, voiced at confidence 0.5
  (SwiftF0's documented bar; PESTO documents none). Look-ahead, the
  delay for the live use, is measured (the least future audio after which
  a frame's estimate no longer changes: SwiftF0 120 ms, PESTO 10 ms) and
  the larger of that and the documented one is used (SwiftF0's stream
  finalises a frame after 176 ms). T3's `interferer0` pools the second
  singer and every piano family at 0 dB. Second opinion: a note keeps the
  detector's readings only when the tracker also reads it and the two
  agree within 45 cents, otherwise it is "not measured"; S2's clean
  coverage is minus the change in the not-measured share.
- **Chrome NS** is captured in Chromium (Playwright's build): the mixture
  as the fake capture device (16-bit, 48 kHz, scaled down only if it would
  clip, and scaled back after), getUserMedia with noiseSuppression true and
  echoCancellation and autoGainControl false, recorded by an AudioWorklet,
  aligned to the mixture by cross-correlation. Its delay is the NS-on lag
  minus the NS-off lag over the clean recordings; its real-time factor is
  Chromium's CPU time with NS on minus off over three clean recordings.
- **PESTO's licence (D6).** The code and its bundled MIR-1K checkpoint are
  LGPL-3.0: compatible with a public static site only if its source ships
  with it and it stays a separately loaded module a user can replace; MIR-1K's
  own terms must be read before any weights ship. Recorded as `ok`, with
  these conditions on the card; a "go" for PESTO would carry them.

## 13. Amendment, 2026-12-07: the trackers' input level, before the full arms run

A quick run (two test singers, not reported) found PESTO naming the right
note on 99 % of the annotated frames of a quiet recording (vocadito 3,
RMS about -38 dBFS) yet voicing only 4 % of them at the 0.5 bar. Its
confidence is not a voicing probability: `pesto/model.py` computes it with
a classifier on the input's energy, so the bar is a level gate. Scaled up
12 dB, the same recording's median confidence went from 0.19 to 1.0.
SwiftF0's confidence did not move with level.

Judging PESTO at Vocadito's raw levels would reject it for the recording
level of its singers, not for its pitch. An expert would either calibrate
the bar per level or fix the level; the second is the one a live app can
do. So both trackers now hear every mixture scaled to an active level of
-26 dBov (P.56 over the whole mixture; `trackerInput` in
`qa/eval/arms/run-arms.mjs`). The detector keeps hearing the raw level, as
it does in the app. The trade-off, stated on the card: a live use of PESTO
needs a gain stage in front of it that holds this level, which the arms
do not model, and the whole-mixture level uses audio a live gain stage
would not yet have. The criteria, the bar and the folds are unchanged.

## 14. Amendment, 2026-12-07: Chrome NS captures that slip, before the full arms run

A quick Chrome NS run (two test singers, not reported) lost 7.5 points of
the game's verdict on clean singing, where noise suppression has nothing to
remove. Captured again with suppression off, two of four clean recordings
did not match their own file (r 0.53 and 0.15) yet scored a better verdict
than the file itself, which no copy of a file can do. Matched second by
second, one had dropped a 10 ms buffer at 14 s (every later sample 480
early) and the other had started 16 ms into the file, before the lag search,
which only looked forward, could see it. Both happened while the machine's
four cores were busy; the other two matched at r 1.000 with the file's own
verdict. Readings judged at the wrong moments, not the suppressor, made the
loss.

So a capture is now aligned from 100 ms before the file's start, and each
second of it is matched against the mixture within 50 ms. A slip is a lost
or repeated buffer, so it moves every later sample alike by a whole number
of buffers: Chromium's 10 ms (480 samples) or the recorder's render quantum
(128 samples). A capture in which two matched seconds in a row sit at the
same offset, and that offset is whole buffers (within 2 samples), is taken
again, at most five times; the report counts retakes. Other offsets are
the suppressor's, not slips. Two earlier versions of the check refused
good takes: one refused any second off by more than 2 samples, and with
suppression on a sustained note's phase moved single seconds by a pitch
period; the next refused two seconds in a row at the same offset, and one
held note sat 243 samples off for several seconds on every take, which is
no buffer size. A recording that slips on all five takes is set aside on
both sides of the pairing (the arm and the shipped detector) and counted in
the report, so one recording cannot stop the run and none is scored at the
wrong moments. The suppression-off captures of the clean recordings must
then match their files (the report's `offMinR`), which is what lets the
shipped detector on the mixture stand for the capture path without
suppression. The full run captures on an otherwise idle machine. The
criteria are unchanged.

## 15. Amendment, 2026-12-14: a take must match its mixture, before the Chrome NS rerun

The full Chrome NS run (8 browsers, 784 captures, 166 retakes) failed its
own validity check: one suppression-off capture of a clean recording
matched its file at r 0.03, where every other matched at 0.99 or more, and
the lowest suppressed capture matched its mixture at r 0.01. The verdict it
gave (no-go) is not reported. The slip check could not see either: it
looks for seconds that match at a whole-buffer offset, and a take that
matches nowhere has no such second, so it passed and was scored. The
likeliest cause is a start later than the 100 ms the alignment searches
before the file, which leaves the alignment no true lag to find.

So a take must now match the mixture (r at least 0.3 within 50 ms) in at
least a quarter of its sounding seconds, or it is taken again. The bar
comes from takes captured on an idle machine before this rerun, never
from the run's results: suppressed takes of all 23 clean test recordings
matched 92-100 % of their seconds, and 32 takes of 0 dB mixtures
(traffic, television, babble, instrumental music; 8 recordings) matched 54-100
%, so a quarter leaves real takes twice the room and a take that matches
nowhere none. A take's waveform correlation is a poor bar by itself: the
suppressed path changes the low frequencies' phase, so clean takes that
are aligned to the sample correlate at 0.31-0.91 with their file (most at
0.76-0.93 above 300 Hz).

The take limit rises from five to ten: the longest test recording (38.7
s) slipped on all five takes in 6 of 32 conditions and was set aside
there, which leaves one singer out of those rows. Slips came as often on
an idle machine with three browsers (16 retakes in 48 captures) as under
load, so the rerun keeps eight browsers. The criteria, the bar and the
folds are unchanged.
