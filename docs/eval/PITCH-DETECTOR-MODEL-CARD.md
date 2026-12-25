# Pitch detector: model card and real-singing benchmark

Status 2026-12-07: measured on `b58a072` (the detector and engine blobs the
report names under `detector.sources`), the December changes below included;
the numbers before them were measured on main `1421c88`. Format after
Mitchell et al., "Model Cards for Model Reporting"
(FAT* 2019). The numbers below are generated from
[`pitch-benchmark-vocadito.json`](pitch-benchmark-vocadito.json); the test
`tests/node/pitch-benchmark.test.mjs` fails if the headline rows here and the
report disagree.

## What it is

`VTPitchUtils.detectPitch` (`js/pitch-visualizer.js`), read through the
practice engine's band gate (`js/practice-engine.js`, 52-1600 Hz). One
2048-sample frame (46 ms at 44.1 kHz, 43 ms at 48 kHz) in, one frequency or
"no pitch" out. McLeod & Wyvill's NSDF with the MPM key-maximum pick, plus
hand-written stages for octave errors, formant harmonics, mains hum, fast
pitch, noise and sub-sample lag, and a second reading of the lag over the
frame's newest four periods (37 constants, each explained in the source). No
learned weights. Every stage was tuned on synthetic voices
(`tests/helpers/pitch-sim.js`): before this benchmark nothing had checked it
against a real voice.

**Intended use:** live feedback and in-app scoring of a single voice singing
or speaking into a phone or laptop microphone, as a teaching aid. **Out of
scope:** a diagnosis of any kind, polyphonic audio, singing over a backing
track through the same microphone, and any claim about vocal health or
anatomy.

## How it was measured

- **Data:** [Vocadito](https://zenodo.org/records/5578807) (Bittner, Pasalo,
  Bosch, Meseguer-Brocal & Rubinstein 2021, CC BY 4.0): 40 excerpts of solo
  singing, 817 s, 29 singers of mixed training, 7 languages, consumer
  microphones, F0 annotated every 5.8 ms and corrected by hand. Not in the
  repository; the workflow downloads it and checks Zenodo's MD5 and a pinned
  SHA-256.
- **Frames:** for every annotation, the engine's frame centred on it at the
  default sensitivity's microphone gain, through the engine's own gate
  (`qa/eval/pitch-benchmark.mjs`). Each reading is judged against the
  annotated F0 at the moment it describes, which the detector reports
  (`ageSec`): the annotation itself for a reading of the whole frame, up to
  18 ms after it for one read over the newest periods, interpolated in log
  frequency between annotations as mir_eval resamples a series. That is the
  estimator's accuracy, as mir_eval scores an offline tracker at each
  estimate's own time stamp. What the screen shows at a moment is the frame
  ending there, judged at that moment with no use of the reported age
  ("Live alignment"); the gate holds both.
- **Metrics** (mir_eval.melody definitions; within 50 cents means strictly
  under 50): RPA raw pitch accuracy, RCA raw chroma accuracy (octave errors
  forgiven), OA overall accuracy, VR voicing recall, VFA voicing false alarm.
  The detector gives no pitch guess on a frame it calls unvoiced, so RPA here
  counts only answered frames, for every tracker in the comparison.
- **Intervals:** percentile bootstrap over recordings (2000 resamples, seed
  7). Frames inside one recording are not independent; resampling frames
  would make the intervals several times too narrow. Ablations use a paired
  bootstrap: the same recordings resampled for both conditions.
- **Independent oracle:** mir_eval 0.8.2 recomputed VR, VFA, RPA, RCA and OA
  for all 40 recordings from the detector's own estimates and the reference
  each was judged against: largest difference from our metric code 0.0
  (`oracle` in the report). It checks the counting, not the choice of the
  moment a reading is judged at; that is held by its own tests (a glide read
  over the newest periods scores 90 % or more only when judged at the moment
  it describes, and a whole-frame reading is judged at its annotation).
- **Baselines:** pYIN (Mauch & Dixon 2014, librosa, its own HMM voicing),
  CREPE tiny and full (Kim et al. 2018, torchcrepe, voiced at torchcrepe's
  suggested 0.21) decoded as in the paper (weighted average of the bins
  around the peak), CREPE full also with torchcrepe's default Viterbi
  decoder, and textbook YIN
  (de Cheveigné & Kawahara 2002), on the same recordings and annotation grid
  (`qa/eval/baselines.py`).

## Results

### Headline

| Metric | Value | 95 % interval |
| --- | --- | --- |
| RPA | 97.9 % | 97.0 % to 98.5 % |
| RCA | 98.5 % | 98.1 % to 98.8 % |
| OA | 90.7 % | 89.1 % to 92.2 % |
| VR | 99.4 % | 99.1 % to 99.6 % |
| VFA | 23.3 % | 19.6 % to 27.6 % |
| octave up / down (of frames both voiced) | 0.1 % / 0.5 % | 0.1 % to 1.2 % (down) |
| median error when right | 2.3 cents | 2.1 to 2.6 |

### What changed in December 2026

Three defects this benchmark found, fixed in `js/pitch-visualizer.js` and
measured on the same 40 recordings (every annotation; the noise rows every
second one):

| | Before (main `1421c88`) | After |
| --- | --- | --- |
| RPA, frame centred | 97.5 % | 97.9 % |
| octave down | 0.9 % | 0.5 % |
| median error when right | 2.8 c | 2.3 c |
| VR | 99.6 % | 99.4 % |
| RPA at the moment shown (live) | 81.9 % | 90.0 % |
| median error at the moment shown | 12.3 c | 7.3 c |
| the game's verdict: 200 ms mean within 15 c of the voice's (of sung moments) | 66.7 % | 84.9 % |
| how far back the reading shown is | 23 ms | 9.5 ms median (6.1 to 18.9, p10 to p90) |
| wrong note at 0 dB, white noise (of answered frames) | 15.6 % | 1.3 % |
| wrong note at 0 dB, pink noise | 13.5 % | 4.9 % |
| RPA at 0 dB, white / pink | 20.9 % / 35.2 % | 24.0 % / 37.2 % |

- **Noise:** a pick whose half or third of a lag is nearly as periodic as
  it (`AMBIG_C`) is not named, unless that part is equally aperiodic at its
  own multiples (`FLAT_TOL`: noise adds the same at every lag), when the
  part is the period. Abstaining alone cost sung frames; taking the part
  when it is flat gave them back.
- **Octave down:** the odd-harmonic rule also needs a subharmonic-to-harmonic
  ratio (Sun 2002) of 0.25 under 320 Hz (`SHR_MIN`).
- **Lag:** the period is read again over the frame's newest four periods
  (`TAIL_PERIODS`), and the detector reports how far back the moment its
  reading describes is (`ageSec`; the engine's frames carry it as
  `pitchAgeMs`).

The trade-offs, recorded: VR fell 0.2 points (frames under noise the
detector now leaves unread); the newest-period reading is noisier than the
whole frame in heavy noise (on these recordings under pink noise at 5 dB,
every second frame, its median error is 4.9 cents against 4.0 with a
stricter clarity floor of 0.9, which would make the live reading worse,
67.4 % against 70.1 %); a bass voice under about 94 Hz gets no fresher
reading, as four of its periods do not fit the frame; and at 0 dB the
detector still answers only a quarter to two fifths of the sung frames.

CPU: 0.35 ms a frame in Node 22 on a shared 4-core container; in Chromium
0.40 ms (p95 0.60) at full speed and 2.4 ms (p95 4.2) with the CPU throttled
6x, against 0.30 (0.50) and 1.9 (3.2) before (`qa/eval/pitch-cpu.mjs`). One
frame comes every 16.7 ms at 60 frames a second. Not yet measured on a
phone: [PITCH-DEVICE-PLAN.md](PITCH-DEVICE-PLAN.md).

### Against other trackers

Same 40 recordings and annotation grid. RPA counts the frames each tracker
calls voiced, as for this detector; the third column is RPA when a learned
tracker must guess on every sung frame. "Minus this app" columns are paired
differences in percentage points (cents for the error) with 95 % intervals
from the paired bootstrap over recordings. Each tracker at its default
voicing threshold (CREPE 0.21, pYIN its own HMM).

| Tracker | RPA | RPA, a guess on every sung frame | OA | OA at its best threshold | VFA | median error | RPA minus this app | OA minus this app | median error minus this app |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **This app (shipped)** | 97.9 % (97.0 % to 98.5 %) | no guess | 90.7 % | 92.6 % at 0.75 | 23.3 % | 2.3 c |  |  |  |
| pYIN (librosa) | 98.4 % (97.7 % to 98.9 %) | 98.5 % | 88.0 % | 90.8 % at 0.1 | 32.2 % | 4.1 c | +0.5 (+0.2 to +0.9) | -2.7 (-4.0 to -1.6) | +1.7 (+1.6 to +1.8) |
| CREPE tiny (weighted average, as in the paper) | 97.5 % (96.2 % to 98.5 %) | 97.5 % | 79.1 % | 91.7 % at 0.6 | 56.5 % | 5.5 c | -0.4 (-1.9 to +0.9) | -11.6 (-13.5 to -9.6) | +3.2 (+3.0 to +3.4) |
| CREPE full (weighted average, as in the paper) | 98.4 % (97.7 % to 98.9 %) | 98.4 % | 82.9 % | 92.8 % at 0.7 | 47.3 % | 4.9 c | +0.5 (-0.4 to +1.5) | -7.9 (-9.4 to -6.2) | +2.6 (+2.4 to +2.7) |
| CREPE full (Viterbi, torchcrepe default) | 98.5 % (98.0 % to 98.9 %) | 98.7 % | 87.2 % | 93.0 % at 0.7 | 34.8 % | 7.5 c | +0.6 (-0.2 to +1.6) | -3.5 (-4.9 to -2.0) | +5.2 (+5.0 to +5.3) |
| Textbook YIN (threshold 0.1) | 90.6 % (88.3 % to 92.5 %) | no guess | 88.2 % |  | 16.4 % | 7.3 c |  |  |  |

The trackers' rows are the same numbers as before December (they do not
depend on this detector); only the paired differences against it changed.
Each tracker is judged at its own frames' times, as this detector is at the
moment each of its readings describes.

- **Pitch:** pYIN is 0.5 points better on RPA (0.2 to 0.9; it was 0.8
  before December) and CREPE full about as much, though its intervals cross
  zero. CREPE tiny is level. On real singing the shipped detector is good,
  not the best. pYIN plays at home here: Vocadito's F0 was made in Tony,
  which starts from pYIN's estimate, and one annotator corrected it
  (Bittner et al. 2021, section 2.2.1). Part of pYIN's lead may be that head
  start.
- **Precision when right:** this detector's median error is 2.3 cents,
  against 4.1 for pYIN and 4.9 to 5.5 for CREPE decoded as in the paper.
  torchcrepe's default Viterbi decoder returns a 20-cent bin plus up to
  20 cents of random dither, so its 7.5 cents is a floor set by the
  decoder, not by the network. Both decoders are shown so that the
  default's dither does not make this detector look finer than it is.
- **Silence (OA, VFA):** at the default thresholds this detector leads on OA
  by 2.7 points over pYIN and 3.5 to 11.6 over CREPE, because CREPE calls much
  of the silence voiced. That lead is a threshold choice, not a better
  detector. At each tracker's best threshold on this data, OA is 92.6 %
  here (MIN_CLARITY 0.75, every second frame), 90.8 % for pYIN, 91.7 % for
  CREPE tiny and 92.8 % to 93.0 % for CREPE full. Picking a threshold on
  the test set flatters every tracker the same way.
- **Cost:** wall time for all 40 recordings on a shared 4-core container
  busy with other runs, so read the ratios, not the seconds: pYIN 100 s
  (hop 256 samples), CREPE tiny 295 s and CREPE full 1415 s (Viterbi
  1228 s) at a 10 ms hop, this detector about 50 s (0.35 ms a frame) at the
  annotations' 5.8 ms. CREPE full is 89 MB of weights; it does not fit a
  live loop on a low-end phone.

### Live alignment

With the frame ending at the moment shown and judged there, RPA is 90.0 %
(87.9 % to 92.0 %) and the median error 7.3 cents; it was 81.9 % and 12.3
cents when the reading described the frame's middle, 23 ms back (the same
detector without its newest-period reading: 82.3 %, every second frame). In
vibrato (5-6 cycles a second, ±50-100 cents) and at note changes the reading
on screen now trails the voice by 9.5 ms at the median. A ±40-cent note score
over a held note was barely affected either way; a moment-by-moment trace is.

### The game's verdict

The app's narrowest judgement is the pitch game's (`js/pitch-game.js`): the
mean deviation of the readings over the last 200 ms, starting again after a
frame with no reading, is "perfect" within 15 cents. On the live frames, of
the 58162 moments sung through the whole 200 ms before them, the readings'
mean is within 15 cents of the annotations' mean over the same frames on
84.9 % (80.4 % to 88.6 %); it was 66.7 % on main (62.3 % to 70.7 %, computed
the same way). A moment with no reading counts as a miss. This measures
whether the game's verdict follows the voice, not how a learner hears it;
the gate fails a drop of more than a point (`VERDICT_DROP`).

### By pitch band

| Band | voiced frames | RPA | VR | octave down | median error |
| --- | --- | --- | --- | --- | --- |
| under 160 Hz | 23804 | 97.8 % | 99.1 % | 0.2 % | 3.3 c |
| 160-320 Hz | 57897 | 97.8 % | 99.5 % | 0.8 % | 2.2 c |
| 320-640 Hz | 11325 | 98.9 % | 99.8 % | 0.1 % | 1.7 c |
| 640 Hz and up | 0 | not in the data | | | |

### Noise

Noise added at a signal-to-noise ratio measured against the sung frames only.

| Noise | SNR | RPA | VR | wrong note (of answered) | octave down | OA |
| --- | --- | --- | --- | --- | --- | --- |
| white | 20 dB | 97.2 % | 98.7 % | 1.5 % | 0.5 % | 93.8 % |
| white | 10 dB | 90.7 % | 92.1 % | 1.5 % | 0.4 % | 92.4 % |
| white | 0 dB | 24.0 % | 24.4 % | 1.3 % | 0.1 % | 49.8 % |
| pink | 20 dB | 97.3 % | 98.9 % | 1.6 % | 0.5 % | 93.5 % |
| pink | 10 dB | 91.7 % | 93.8 % | 2.3 % | 0.5 % | 92.7 % |
| pink | 0 dB | 37.2 % | 39.1 % | 4.9 % | 1.2 % | 58.5 % |

At 0 dB the detector named a wrong note on 13-16 % of the frames it
answered, most of them an octave down; it now names one on 1.3 % (white) and
4.9 % (pink), and reads more of the sung frames right than it did. The gate
holds that line: a wrong note on more than 10 % of the frames answered at
0 dB, nothing answered there, or 0 dB RPA more than 2 points under the
committed report fails the run (`NOISE_WRONG_MAX`, `NOISE_RPA_DROP`), so
that saying nothing everywhere cannot pass it.

### Devices and rooms

What a cheap phone, a call or a room does to the voice before the detector
hears it, as a fixed suite of corruptions (`qa/eval/degrade.cjs`), each
checked against the property it is named for in
`tests/node/pitch-degrade.test.mjs`: the telephone band (ITU-T G.712,
300-3400 Hz), a narrowband call (8 kHz, 8-bit mu-law, G.711), hard clipping
at half and a fifth of the peak, two rooms (an exponentially decaying noise
tail: RT60 0.3 s with a direct-to-reverberant ratio of 0 dB, a phone held
near the mouth in a furnished room; RT60 0.8 s at -5 dB, a phone on a table
across a bare room or a bathroom), a phone's automatic gain control (5 ms
attack, 300 ms release, up to +30 dB) and 5 % of 20 ms packets lost. Mains
hum is already in the synthetic voices.

**On synthetic singing** (measured 2026-12-11): four sung lines, a low man
from G2, a man from C3, a woman from A3 and from G4, each a scale up a fifth
and an octave and back, then a high and a low note alone, over a pink
background 40 dB down. Readings / wrong notes among readings / silent frames
read as a note, in %:

| Corruption | man G2 | man C3 | woman A3 | woman G4 |
| --- | --- | --- | --- | --- |
| clean | 97.6 / 2.5 / 0 | 98.1 / 2.0 / 0 | 99.0 / 4.9 / 0 | 100 / 5.8 / 0 |
| telephone band | 96.6 / 2.0 / 0 | 98.1 / 2.5 / 0 | 98.6 / 4.9 / 0 | 100 / 5.3 / 0 |
| narrowband call | 97.6 / 2.0 / 0 | 98.6 / 2.5 / 0 | 99.0 / 5.4 / 0 | 100 / 5.3 / 0 |
| clipped at 1/2 | 97.1 / 2.0 / 0 | 98.6 / 2.5 / 0 | 99.0 / 5.9 / 0 | 100 / 5.3 / 0 |
| clipped at 1/5 | 96.6 / 2.0 / 0 | 99.0 / 3.4 / 0 | 98.6 / 4.9 / 0 | 100 / 5.3 / 0 |
| automatic gain | 97.6 / 2.5 / 0 | 98.1 / 2.0 / 0 | 98.6 / 4.4 / 0 | 100 / 5.8 / 0 |
| 5 % packets lost | 94.7 / 2.6 / 0 | 97.6 / 4.0 / 0 | 98.6 / 6.4 / 0 | 100 / 6.8 / 0 |
| room 0.3 s, 0 dB | 97.1 / 3.0 / 18 | 99.0 / 6.8 / 16 | 98.6 / 9.8 / 14 | 99.0 / 9.8 / 16 |
| room 0.8 s, -5 dB | 98.6 / 8.8 / 62 | 99.0 / 16.6 / 60 | 98.1 / 36.9 / 60 | 99.0 / 24.4 / 68 |

The device side changes almost nothing: the detector reads periodicity, so
a fundamental cut by the telephone band is still heard from its harmonics,
and clipping keeps the period. The test holds each of them to at most 5
points fewer readings and 2 more wrong notes or false alarms than clean.

**Rooms are the weakness.** In a small room the tail after a note reads as
the note going on (14-18 % of silent frames) and wrong notes rise to about
10 %. In a hard room wrong notes reach 37 % of readings on the woman's line,
mostly an octave down just after the octave leap, while the lower note is
still ringing, and two thirds of the silent frames read as a note. The same
5-point rule turns red there (the test checks that it does), and the room
rows are held to ceilings at the measured values plus a small margin, so
they can only get better. A fix is a separate piece of work: a voicing gate
that recognises a tail decaying at the room's rate, or an octave check that
prefers the newer onset; neither is attempted here.

**On real singing**, the full nightly run now adds one row per corruption to
the report (`report.device`), and `--devices` adds them to a quick run.
They are reported, not gated: the real-data numbers have not been measured
yet (the recordings cannot be downloaded in the session that wrote this),
and a gate set before a first measurement would be a guess. Once a nightly
report has them, the gate can take the same shape as Noise's.

### Real noise, rooms and the app's piano (provisional)

Real recordings of homes, streets, a bus, television stand-ins, a second
singer and the app's own piano, mixed under the singing at an active-level
signal-to-noise ratio (ITU-T P.56, both sides), as the plan pre-registered
([NOISE-BENCHMARK-PLAN.md](NOISE-BENCHMARK-PLAN.md)). Unlike the devices and
rooms above, these are recordings and measured room responses, not filters
and a synthetic tail. The bands below are provisional: they come from mixtures, not from learners' rooms, and the
app does not show them yet. Every number below is written by
`node qa/eval/noise-card.mjs --write` from
[noise-benchmark.json](noise-benchmark.json); a test fails when the two
disagree.

<!-- noise-card:start (written by qa/eval/noise-card.mjs from docs/eval/noise-benchmark.json) -->

Test fold: 14 Vocadito singers the method never saw while it was set up (qa/eval/corpus/folds.v1.json), live alignment (the frame ends at the moment it is shown), read at every other annotated frame. SNR is the voice's active level over the interferer's (ITU-T P.56). A note is judged by the median of its readings against the median of its annotated pitch; with under half its frames read, it is not measured. "Reading the interferer": answered frames on the other voice's or the piano's pitch and not the singer's. Intervals: 95 %, singers resampled. For scale: Vocadito's second annotator's notes agree with the first's within 45 c on 92.4 % of the test fold's notes; the detector is judged against the first annotator's F0, which started from pYIN, so its clean score is not a claim to beat people.

| Interferer | SNR | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the interferer |
| --- | --- | --- | --- | --- | --- | --- |
| clean | | 98.9 % (97.8 to 99.6) | 90.5 % | 0.7 % (0.1 to 1.9) | 0.3 % | - |
| living room (DEMAND) | 0 dB | 68.7 % (63.5 to 72.5) | 54.1 % | 16.2 % (12.4 to 20.7) | 18.0 % | - |
| living room (DEMAND) | 10 dB | 98.4 % (96.5 to 99.4) | 88.7 % | 1.2 % (0.4 to 2.4) | 0.4 % | - |
| living room (DEMAND) | 20 dB | 99.0 % (97.9 to 99.7) | 90.7 % | 0.7 % (0.1 to 1.9) | 0.2 % | - |
| kitchen (DEMAND) | 0 dB | 81.7 % (78.7 to 84.5) | 67.3 % | 6.2 % (4.1 to 8.4) | 12.9 % | - |
| kitchen (DEMAND) | 10 dB | 98.3 % (96.7 to 99.3) | 89.7 % | 1.2 % (0.5 to 2.2) | 0.5 % | - |
| kitchen (DEMAND) | 20 dB | 99.0 % (97.9 to 99.7) | 90.7 % | 0.7 % (0.1 to 1.9) | 0.2 % | - |
| street traffic (DEMAND) | 0 dB | 59.9 % (54.5 to 64.9) | 48.7 % | 21.8 % (16.4 to 26.0) | 23.4 % | - |
| street traffic (DEMAND) | 10 dB | 95.7 % (93.6 to 97.5) | 86.7 % | 3.5 % (2.2 to 5.1) | 0.7 % | - |
| street traffic (DEMAND) | 20 dB | 99.0 % (98.2 to 99.6) | 90.5 % | 0.6 % (0.1 to 1.5) | 0.3 % | - |
| bus (DEMAND) | 0 dB | 74.2 % (70.6 to 78.2) | 63.5 % | 10.5 % (7.7 to 14.5) | 17.0 % | - |
| bus (DEMAND) | 10 dB | 98.0 % (96.4 to 99.0) | 88.7 % | 1.2 % (0.6 to 2.2) | 0.9 % | - |
| bus (DEMAND) | 20 dB | 99.0 % (97.9 to 99.8) | 90.6 % | 0.6 % (0.0 to 1.8) | 0.3 % | - |
| home sounds (FSD50K) | 0 dB | 82.6 % (79.0 to 86.6) | 68.4 % | 11.7 % (7.6 to 15.8) | 6.4 % | - |
| home sounds (FSD50K) | 10 dB | 97.4 % (96.2 to 98.4) | 86.8 % | 2.1 % (1.2 to 3.2) | 0.4 % | - |
| home sounds (FSD50K) | 20 dB | 98.9 % (97.8 to 99.6) | 90.2 % | 0.7 % (0.1 to 1.9) | 0.3 % | - |
| street sounds (FSD50K) | 0 dB | 74.8 % (65.3 to 83.8) | 63.7 % | 15.9 % (6.8 to 28.0) | 11.1 % | - |
| street sounds (FSD50K) | 10 dB | 96.4 % (93.5 to 98.6) | 84.7 % | 3.1 % (0.8 to 6.0) | 0.5 % | - |
| street sounds (FSD50K) | 20 dB | 98.8 % (97.7 to 99.6) | 90.1 % | 0.9 % (0.1 to 2.0) | 0.3 % | - |
| television: one talker (MUSAN) | 0 dB | 72.1 % (67.6 to 76.9) | 56.5 % | 25.1 % (19.2 to 30.5) | 3.7 % | - |
| television: one talker (MUSAN) | 10 dB | 94.4 % (92.4 to 96.3) | 81.8 % | 5.3 % (3.1 to 7.5) | 0.3 % | - |
| television: one talker (MUSAN) | 20 dB | 98.7 % (97.4 to 99.5) | 89.7 % | 1.0 % (0.2 to 2.3) | 0.3 % | - |
| babble: four talkers (MUSAN) | 0 dB | 52.7 % (47.2 to 58.8) | 36.4 % | 39.1 % (29.8 to 46.8) | 13.4 % | - |
| babble: four talkers (MUSAN) | 10 dB | 95.3 % (92.8 to 97.3) | 82.2 % | 4.1 % (2.5 to 6.0) | 0.6 % | - |
| babble: four talkers (MUSAN) | 20 dB | 98.9 % (97.8 to 99.6) | 90.5 % | 0.7 % (0.1 to 1.9) | 0.3 % | - |
| music with singing (MUSAN) | 0 dB | 41.6 % (37.0 to 45.9) | 29.0 % | 51.8 % (46.4 to 57.3) | 13.6 % | - |
| music with singing (MUSAN) | 10 dB | 92.3 % (90.3 to 93.8) | 79.8 % | 7.1 % (5.5 to 9.0) | 0.6 % | - |
| music with singing (MUSAN) | 20 dB | 98.6 % (97.3 to 99.5) | 90.3 % | 1.1 % (0.3 to 2.4) | 0.3 % | - |
| instrumental music (MUSAN) | 0 dB | 44.3 % (37.7 to 49.1) | 30.6 % | 48.5 % (41.1 to 57.6) | 14.0 % | - |
| instrumental music (MUSAN) | 10 dB | 92.9 % (88.9 to 95.4) | 79.0 % | 6.6 % (4.2 to 10.3) | 0.5 % | - |
| instrumental music (MUSAN) | 20 dB | 98.8 % (97.4 to 99.7) | 90.7 % | 1.0 % (0.2 to 2.4) | 0.2 % | - |
| a second singer (Vocadito) | 0 dB | 50.3 % (40.8 to 57.6) | 36.1 % | 48.4 % (40.8 to 58.1) | 2.6 % | 30.9 % |
| a second singer (Vocadito) | 10 dB | 89.6 % (84.0 to 93.3) | 75.9 % | 10.0 % (6.2 to 15.5) | 0.5 % | 18.7 % |
| a second singer (Vocadito) | 20 dB | 98.6 % (97.3 to 99.5) | 89.9 % | 1.1 % (0.2 to 2.5) | 0.3 % | 11.3 % |

| The app's piano | voice to piano | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the piano |
| --- | --- | --- | --- | --- | --- | --- |
| single notes, unison | -10 dB | 90.4 % (87.5 to 92.5) | 44.3 % | 9.6 % (7.5 to 12.5) | 0.0 % | 7.9 % |
| single notes, unison | 0 dB | 97.0 % (95.7 to 98.0) | 76.3 % | 3.0 % (2.0 to 4.3) | 0.0 % | 5.4 % |
| single notes, unison | 10 dB | 98.8 % (98.0 to 99.5) | 89.1 % | 1.0 % (0.3 to 1.8) | 0.2 % | 3.6 % |
| single notes, an octave below | -10 dB | 1.4 % (0.1 to 2.9) | 0.6 % | 98.6 % (97.1 to 99.9) | 2.4 % | 18.2 % |
| single notes, an octave below | 0 dB | 10.9 % (6.5 to 15.2) | 6.4 % | 88.9 % (84.3 to 93.4) | 1.8 % | 13.7 % |
| single notes, an octave below | 10 dB | 54.4 % (42.7 to 67.0) | 44.2 % | 45.3 % (32.5 to 57.2) | 0.5 % | 5.7 % |
| single notes, an octave above | -10 dB | 78.9 % (69.7 to 85.1) | 35.3 % | 21.0 % (14.8 to 30.3) | 0.1 % | 5.0 % |
| single notes, an octave above | 0 dB | 94.9 % (92.7 to 96.3) | 62.3 % | 5.1 % (3.7 to 7.3) | 0.0 % | 2.2 % |
| single notes, an octave above | 10 dB | 98.7 % (97.7 to 99.5) | 86.8 % | 1.2 % (0.4 to 2.2) | 0.1 % | 1.0 % |
| single notes, 2 semitones above | -10 dB | 8.5 % (5.2 to 11.6) | 2.9 % | 91.5 % (88.4 to 94.8) | 0.1 % | 14.6 % |
| single notes, 2 semitones above | 0 dB | 43.5 % (35.7 to 49.3) | 18.7 % | 56.4 % (50.5 to 64.1) | 0.3 % | 7.5 % |
| single notes, 2 semitones above | 10 dB | 94.1 % (90.1 to 96.5) | 75.5 % | 5.6 % (3.2 to 9.4) | 0.3 % | 2.8 % |
| the one-note loop, unison | -10 dB | 93.1 % (89.7 to 95.3) | 55.4 % | 6.9 % (4.7 to 10.3) | 0.0 % | 14.1 % |
| the one-note loop, unison | 0 dB | 97.3 % (95.9 to 98.5) | 80.4 % | 2.7 % (1.5 to 4.1) | 0.0 % | 9.2 % |
| the one-note loop, unison | 10 dB | 98.7 % (97.8 to 99.5) | 89.0 % | 1.0 % (0.3 to 1.8) | 0.3 % | 6.4 % |
| the one-note loop, an octave below | -10 dB | 10.1 % (6.5 to 14.1) | 4.9 % | 89.7 % (85.5 to 93.4) | 1.9 % | 40.0 % |
| the one-note loop, an octave below | 0 dB | 28.5 % (21.7 to 35.1) | 19.2 % | 71.0 % (64.2 to 77.9) | 1.6 % | 26.2 % |
| the one-note loop, an octave below | 10 dB | 63.0 % (54.5 to 71.6) | 51.7 % | 36.5 % (27.8 to 45.3) | 0.6 % | 11.2 % |
| the one-note loop, an octave above | -10 dB | 85.5 % (77.9 to 90.7) | 46.8 % | 14.5 % (9.3 to 22.1) | 0.0 % | 8.5 % |
| the one-note loop, an octave above | 0 dB | 95.5 % (92.9 to 97.2) | 71.2 % | 4.5 % (2.8 to 7.1) | 0.0 % | 1.8 % |
| the one-note loop, an octave above | 10 dB | 98.4 % (97.1 to 99.4) | 87.6 % | 1.4 % (0.4 to 2.7) | 0.2 % | 0.2 % |
| the one-note loop, 2 semitones above | -10 dB | 29.6 % (23.0 to 34.8) | 12.9 % | 70.4 % (65.2 to 77.0) | 0.0 % | 26.4 % |
| the one-note loop, 2 semitones above | 0 dB | 58.1 % (49.8 to 64.2) | 39.6 % | 41.7 % (35.6 to 50.1) | 0.3 % | 11.5 % |
| the one-note loop, 2 semitones above | 10 dB | 94.5 % (89.8 to 96.9) | 80.5 % | 5.2 % (2.8 to 9.6) | 0.3 % | 2.0 % |
| the chord loop, unison | -10 dB | 21.0 % (15.8 to 25.0) | 13.3 % | 77.4 % (73.1 to 83.0) | 7.1 % | 3.5 % |
| the chord loop, unison | 0 dB | 40.9 % (33.0 to 48.0) | 31.5 % | 57.2 % (49.9 to 65.3) | 4.5 % | 4.5 % |
| the chord loop, unison | 10 dB | 87.0 % (83.8 to 89.9) | 77.4 % | 12.3 % (9.4 to 15.5) | 0.7 % | 5.3 % |

| Condition | fold | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the interferer |
| --- | --- | --- | --- | --- | --- | --- |
| a phone's microphone (high-pass 150 Hz) | test | 98.9 % (97.6 to 99.7) | 90.6 % | 1.0 % (0.2 to 2.4) | 0.1 % | - |
| a phone's microphone (high-pass 150 Hz), living room 10 dB | test | 98.4 % (96.9 to 99.4) | 88.3 % | 1.4 % (0.4 to 3.0) | 0.2 % | - |
| a Bluetooth headset, wideband (16 kHz) | test | 98.9 % (97.8 to 99.6) | 90.4 % | 0.9 % (0.1 to 2.0) | 0.2 % | - |
| a Bluetooth headset, wideband (16 kHz), living room 10 dB | test | 98.4 % (96.9 to 99.3) | 88.3 % | 1.4 % (0.5 to 2.7) | 0.2 % | - |
| a Bluetooth headset, narrowband (8 kHz) | test | 97.7 % (94.8 to 99.3) | 89.1 % | 1.8 % (0.5 to 4.3) | 0.5 % | - |
| a Bluetooth headset, narrowband (8 kHz), living room 10 dB | test | 97.6 % (94.9 to 99.1) | 87.8 % | 2.0 % (0.7 to 4.3) | 0.4 % | - |
| hotel room, mic 0.93 m, RT60 1.65 s | cal | 85.5 % (78.3 to 91.1) | 62.1 % | 13.8 % (8.5 to 20.6) | 0.7 % | - |
| hotel room, mic 0.93 m, RT60 1.65 s, living room 10 dB | cal | 81.6 % (76.7 to 87.3) | 58.2 % | 15.6 % (10.7 to 21.1) | 3.3 % | - |
| small office, mic 1.42 m, RT60 1.04 s | cal | 79.9 % (72.9 to 86.0) | 54.9 % | 19.5 % (13.6 to 26.4) | 0.7 % | - |
| small office, mic 1.42 m, RT60 1.04 s, living room 10 dB | cal | 74.5 % (68.4 to 81.3) | 50.0 % | 18.9 % (14.6 to 23.2) | 8.2 % | - |
| small office, mic 1.16 m, RT60 1.29 s | cal | 82.5 % (78.7 to 86.6) | 52.7 % | 16.0 % (12.3 to 19.9) | 1.8 % | - |
| small office, mic 1.16 m, RT60 1.29 s, living room 10 dB | cal | 77.3 % (72.9 to 82.6) | 49.9 % | 17.5 % (13.9 to 21.2) | 6.3 % | - |
| small office, mic 0.91 m, RT60 1.63 s | cal | 86.0 % (78.8 to 91.7) | 62.5 % | 13.4 % (8.1 to 20.3) | 0.7 % | - |
| small office, mic 0.91 m, RT60 1.63 s, living room 10 dB | cal | 81.0 % (74.4 to 87.4) | 57.3 % | 15.0 % (10.0 to 21.5) | 4.6 % | - |
| meeting room, mic 1.49 m, RT60 1.35 s | cal | 69.9 % (59.6 to 78.1) | 42.4 % | 28.1 % (20.6 to 37.7) | 2.8 % | - |
| meeting room, mic 1.49 m, RT60 1.35 s, living room 10 dB | cal | 67.2 % (58.6 to 74.9) | 38.5 % | 27.3 % (20.1 to 35.9) | 7.6 % | - |
| small office, mic 1.15 m, RT60 1.28 s | test | 86.4 % (81.9 to 89.6) | 58.7 % | 12.7 % (9.8 to 16.8) | 1.1 % | - |
| small office, mic 1.15 m, RT60 1.28 s, living room 10 dB | test | 83.8 % (77.9 to 88.0) | 56.1 % | 14.1 % (11.0 to 18.7) | 2.4 % | - |
| small office, mic 0.89 m, RT60 1.48 s | test | 91.7 % (88.1 to 94.6) | 67.8 % | 8.0 % (5.2 to 11.6) | 0.3 % | - |
| small office, mic 0.89 m, RT60 1.48 s, living room 10 dB | test | 90.3 % (85.5 to 93.5) | 67.1 % | 8.9 % (6.2 to 13.0) | 0.9 % | - |
| meeting room, mic 1.16 m, RT60 1.48 s | test | 79.3 % (71.3 to 84.6) | 52.8 % | 19.5 % (14.7 to 27.2) | 1.4 % | - |
| meeting room, mic 1.16 m, RT60 1.48 s, living room 10 dB | test | 78.5 % (69.9 to 84.1) | 50.8 % | 20.0 % (15.0 to 27.5) | 1.9 % | - |
| high voices (VocalSet), clean | test | 99.4 % (98.1 to 100.0) | 93.7 % | 0.0 % (0.0 to 0.0) | 0.6 % | - |
| high voices (VocalSet), living room (DEMAND), 0 dB | test | 42.4 % (40.3 to 44.8) | 36.1 % | 24.7 % (19.8 to 30.5) | 43.7 % | - |
| high voices (VocalSet), living room (DEMAND), 10 dB | test | 92.4 % (88.6 to 97.4) | 84.2 % | 3.9 % (0.7 to 8.1) | 3.8 % | - |
| high voices (VocalSet), living room (DEMAND), 20 dB | test | 98.7 % (97.5 to 100.0) | 93.0 % | 1.3 % (0.0 to 2.5) | 0.0 % | - |
| high voices (VocalSet), babble: four talkers (MUSAN), 0 dB | test | 19.0 % (17.1 to 21.1) | 12.7 % | 74.4 % (71.9 to 77.3) | 25.9 % | - |
| high voices (VocalSet), babble: four talkers (MUSAN), 10 dB | test | 80.4 % (76.3 to 84.1) | 67.7 % | 17.0 % (11.5 to 22.7) | 3.2 % | - |
| high voices (VocalSet), babble: four talkers (MUSAN), 20 dB | test | 95.6 % (91.6 to 98.8) | 89.2 % | 3.2 % (1.2 to 5.1) | 1.3 % | - |
| high voices (VocalSet), the app's piano, single notes, unison, 0 dB | test | 96.8 % (93.8 to 100.0) | 80.4 % | 3.2 % (0.0 to 6.2) | 0.0 % | 1.4 % |
| high voices (VocalSet), the app's piano, single notes, unison, 10 dB | test | 99.4 % (98.1 to 100.0) | 92.4 % | 0.6 % (0.0 to 1.9) | 0.0 % | 0.7 % |
| high voices (VocalSet), the app's piano, single notes, an octave below, 0 dB | test | 10.1 % (8.3 to 12.4) | 8.9 % | 89.9 % (87.6 to 91.7) | 0.0 % | 19.1 % |
| high voices (VocalSet), the app's piano, single notes, an octave below, 10 dB | test | 24.7 % (20.1 to 29.1) | 19.6 % | 75.3 % (70.9 to 79.9) | 0.0 % | 11.9 % |
| high voices (VocalSet), the app's piano, the one-note loop, unison, 0 dB | test | 98.1 % (96.1 to 100.0) | 84.8 % | 1.9 % (0.0 to 3.9) | 0.0 % | 1.8 % |
| high voices (VocalSet), the app's piano, the one-note loop, unison, 10 dB | test | 99.4 % (98.1 to 100.0) | 91.1 % | 0.6 % (0.0 to 1.9) | 0.0 % | 0.4 % |

Provisional bands (from mixtures, not rooms; pooled real families):

| Fold | singers | amber under | red under | red set by |
| --- | --- | --- | --- | --- |
| calibration | 15 | 12.6 dB | 13.9 dB | wrong notes |
| test | 14 | 9.0 dB (8.6 to 9.4) | 9.1 dB (8.4 to 9.9) | wrong notes |

On the calibration and the test folds red starts at or above amber: wrong notes pass 5 % before note accuracy falls 5 points, so there is no amber band, only red.

| Planted defect | seen? | detail |
| --- | --- | --- |
| December 6 noise reproduced (white and pink, voiced-frame SNR) | yes | white and pink at 20, 10 and 0 dB within 0.5 point of the committed RPA |
| clarity floor lowered from 0.55 to 0.3, babble at 0, 5 and 10 dB | yes | babble 0 dB: gross, VFA moved; babble 5 dB: gross, VFA moved; babble 10 dB: VFA moved |
| the trill's 250 ms piano blank removed, piano 2 semitones above | yes | cal: mode credit to the piano rose beyond the shipped interval; test: mode credit to the piano rose beyond the shipped interval |

Arms, paired against the shipped detector on the same mixtures (points, 95 % interval):

| Arm | verdict | clean notes, 45 c | noisy notes (0-10 dB), 45 c | wrong notes, noisy | high voices | delay | criteria not met |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GTCRN | **no-go** | -0.2 (-0.5 to +0.0) | +7.3 (+4.9 to +9.5) | -6.4 (-7.7 to -5.4) | -3.2 (-6.6 to +0.0) | 32 ms | D4 high.noteAcc45 lo95 >= -0.02 |
| Speex preprocess | **no-go** | -0.2 (-0.5 to +0.0) | -0.5 (-2.4 to +0.6) | -1.3 (-1.9 to -0.8) | -3.8 (-6.5 to -1.2) | 3 ms | D1 clean.verdict lo95 >= -0.02; D2 noise.noteAcc45 point >= 0.03; D2 noise.noteAcc45 lo99 > 0; D4 high.noteAcc45 lo95 >= -0.02 |
| RNNoise 0.2 | **go** | +0.1 (+0.0 to +0.3) | +10.7 (+9.7 to +11.8) | -7.5 (-9.1 to -5.8) | -0.6 (-1.9 to +0.0) | 20 ms | none (passes in front of the detector) |
| webrtcaec3.js, the piano as reference | **no-go** | +0.0 (+0.0 to +0.0) | - | - | - | 9 ms | E1 piano0.lockRel point <= -0.5; E2 pianoUnison10.noteAcc45 lo95 >= -0.02; E2 pianoUnison10.longNoteVR lo95 >= -0.02 |
| Chrome's noise suppression (pitch only) | **no-go** | -0.3 (-1.1 to +0.2) | +6.8 (+5.4 to +7.9) | -3.4 (-4.8 to -1.7) | -1.3 (-2.6 to +0.0) | 3 ms | D1 clean.noteAcc45 lo95 >= -0.01; D1 clean.verdict lo95 >= -0.02; D4 high.noteAcc45 lo95 >= -0.02 |
| SwiftF0 | **go** | +0.4 (+0.0 to +1.2) | +13.6 (+12.7 to +14.5) | -9.5 (-10.9 to -7.8) | -0.6 (-1.8 to +0.0) | 176 ms | none (passes as a second opinion after each note) |
| PESTO | **no-go** | -2.7 (-4.3 to -1.3) | +7.5 (+5.4 to +9.3) | -10.3 (-12.1 to -8.4) | -43.7 (-52.3 to -37.1) | 10 ms | T1 clean.noteAcc45 lo95 >= -0.01; T3 interferer0.lock hi95 <= 0; D4 high.noteAcc45 lo95 >= -0.02; S2 secondOpinion.cleanCoverage lo95 >= -0.03 |

Points are the arm minus the shipped detector, in percentage points. A tracker's columns are its use instead of the detector, read at each moment from frames centred there; its delay is its look-ahead, which the live use must wait for (40 ms bar). The criteria are the ones pre-registered in docs/eval/noise-arms.v1.json (plan section 7): lo95 and hi95 are the ends of the 95 % singer interval, lo99 the Bonferroni-adjusted low end, and a go is not a ship.

- SwiftF0 as a second opinion: wrong share of measured notes in noise -11.7 (-13.4 to -9.8) points; clean notes still measured -0.9 (-2.0 to -0.1).
- PESTO as a second opinion: wrong share of measured notes in noise -11.4 (-13.0 to -9.5) points; clean notes still measured -4.2 (-6.9 to -2.2).
- Chrome's noise suppression (pitch only): 784 takes captured in real time, 177 taken again for a slip or a take that did not match its file; 4 recordings failed every take and are left out of both sides of the pairing. The unsuppressed takes of the clean recordings matched their files at r 0.979 or more.

<!-- noise-card:end -->

### Ablations

Paired difference against the shipped detector, in percentage points (cents
for the median), with its 95 % interval. Every second annotation frame.

| Stage removed or changed | RPA | OA | VFA | octave down | median error (cents) |
| --- | --- | --- | --- | --- | --- |
| no odd-harmonic octave-down rule | -0.1 (-0.2 to -0.0) | -0.1 (-0.1 to -0.0) | +0.0 (-0.0 to +0.0) | -0.0 (-0.0 to -0.0) | -0.00 (-0.00 to +0.00) |
| no subharmonic-to-harmonic check on an octave down under 320 Hz | -0.4 (-0.8 to -0.1) | -0.2 (-0.5 to -0.1) | +0.0 (+0.0 to +0.0) | +0.4 (+0.1 to +0.8) | -0.01 (-0.01 to -0.00) |
| no noise rule (a refused part of the pick as periodic as it) | +0.0 (-0.0 to +0.0) | -0.1 (-0.1 to -0.0) | +0.2 (+0.1 to +0.3) | +0.0 (+0.0 to +0.1) | +0.00 (+0.00 to +0.00) |
| no second reading over the newest periods (the whole frame's) | -0.0 (-0.2 to +0.1) | -0.0 (-0.2 to +0.1) | +0.1 (-0.1 to +0.3) | -0.0 (-0.0 to -0.0) | +0.43 (+0.26 to +0.60) |
| no spectral line check on an octave down | -0.0 (-0.1 to +0.0) | -0.0 (-0.1 to +0.0) | +0.0 (+0.0 to +0.0) | +0.1 (+0.0 to +0.1) | +0.00 (-0.00 to +0.00) |
| no spectral check on a candidate (FUND_REL) | +0.0 (+0.0 to +0.0) | +0.0 (+0.0 to +0.0) | +0.0 (+0.0 to +0.0) | +0.0 (+0.0 to +0.0) | +0.00 (+0.00 to +0.00) |
| no aperiodicity test (APER_C x100) | -0.0 (-0.1 to +0.0) | -0.0 (-0.0 to +0.0) | +0.0 (+0.0 to +0.0) | -0.0 (-0.0 to +0.0) | +0.00 (+0.00 to +0.00) |
| no fast-pitch guards (HI_MIN_BEST, APER_CAP) | -0.0 (-0.1 to -0.0) | -0.4 (-0.6 to -0.3) | +1.2 (+0.8 to +1.6) | -0.0 (-0.0 to -0.0) | -0.00 (-0.00 to +0.00) |
| no mains-hum rule | +0.0 (+0.0 to +0.0) | -0.0 (-0.0 to -0.0) | +0.0 (+0.0 to +0.1) | +0.0 (+0.0 to +0.0) | +0.00 (+0.00 to +0.00) |
| no sub-sample lag (rounded to the sample) | +0.0 (-0.0 to +0.0) | +0.0 (-0.0 to +0.0) | -0.0 (-0.1 to -0.0) | -0.0 (-0.0 to +0.0) | -0.00 (-0.01 to +0.00) |
| MPM K 0.9 -> 0.8 | -0.2 (-0.8 to +0.3) | -0.1 (-0.5 to +0.2) | -0.1 (-0.1 to -0.0) | -0.2 (-0.5 to -0.0) | +0.01 (-0.00 to +0.02) |
| MPM K 0.9 -> 0.95 | -0.3 (-1.1 to +0.3) | -0.1 (-0.7 to +0.2) | -0.1 (-0.2 to -0.0) | +0.4 (+0.0 to +1.0) | -0.01 (-0.02 to -0.00) |

Read with care: the stages were written for conditions this data barely has
(a phone's low cut, mains hum, whistles, speech). On clean real singing:

- the subharmonic check earns its place: without it the odd-harmonic rule
  takes 0.4 points more of the sung frames an octave down (interval +0.1 to
  +0.8), as it did before December (it cost 0.4 points then). With the check
  the rule itself now gains about 0.1 point of RPA (interval
  -0.2 to -0.0 for removing it);
- the fast-pitch guards earn theirs (1.2 points fewer false alarms), and the
  noise rule 0.2 points of false alarms; its real work is at 0 dB (Noise);
- the newest-period reading changes nothing at the frame's middle but makes
  each reading 0.4 cents finer at the moment it describes; its work is the
  live reading (82.3 % without it, 90.0 % with);
- the whole frame's sub-sample lag no longer shows here: the newest-period
  reading has its own, and only a bass under about 94 Hz keeps the whole
  frame's (a test holds it within a cent at a half-sample lag);
- the other rules make no measurable difference here. That is not evidence
  that they are useless, only that this data cannot show their value. They
  need recordings with the conditions they were written for.

### Voicing threshold

| MIN_CLARITY | RPA | VR | VFA | OA |
| --- | --- | --- | --- | --- |
| 0.35 | 98.1 % | 99.6 % | 32.6 % | 87.7 % |
| 0.45 | 98.1 % | 99.6 % | 27.8 % | 89.3 % |
| 0.55 (shipped) | 97.9 % | 99.4 % | 23.4 % | 90.7 % |
| 0.65 | 97.6 % | 99.0 % | 19.0 % | 91.9 % |
| 0.75 | 96.5 % | 97.7 % | 14.8 % | 92.6 % |
| 0.85 | 92.6 % | 93.4 % | 9.7 % | 91.8 % |

OA would peak near 0.75, at the cost of 1.7 points of voicing recall: a
learner would see "no pitch" on more frames they sang. For a trainer the
missed frame costs more than the false alarm, most of which sit next to
singing (below), so 0.55 stays. This is a trade-off, recorded, not a defect.

### Where the false alarms are

| Distance from the nearest sung frame | unvoiced frames | answered | VFA | share of all false alarms |
| --- | --- | --- | --- | --- |
| 0 ms to 23 ms | 7819 | 4770 | 61.0 % | 42.9 % |
| 23 ms to 100 ms | 18108 | 5308 | 29.3 % | 47.8 % |
| 100 ms and beyond | 21829 | 1034 | 4.7 % | 9.3 % |

Nine in ten false alarms are within 100 ms of singing: half a 46 ms window
still holds the voice, and onsets, releases and annotators' voicing edges do
the rest. In silence or breath more than 100 ms from singing the false-alarm
rate is 4.7 %. (The bins moved a little: an unvoiced frame is now judged at
the moment its reading would describe, so a frame near an edge can fall on
either side of it.)

### Worst recordings

| Recording | singer | language | RPA | VFA | OA |
| --- | --- | --- | --- | --- | --- |
| vocadito_34 | S27 | English | 87.6 % | 51.2 % | 77.4 % |
| vocadito_29 | S23 | French | 97.8 % | 64.2 % | 80.0 % |
| vocadito_24 | S19 | French | 98.5 % | 47.0 % | 82.3 % |
| vocadito_30 | S24 | French+English | 97.2 % | 31.9 % | 84.0 % |
| vocadito_26 | S21 | French | 97.1 % | 39.8 % | 84.7 % |

## Factors, limits and what this does not show

- **Not the deployment population.** Vocadito has one Spanish recording, no
  child, no frame at or above 640 Hz (no high soprano or whistle register),
  and no singer on the app's own microphones in the app's rooms. The app's
  learners are mostly untrained Spanish speakers on phones. Andrew Ng's rule
  applies: the dev set must look like deployment. A consented set of learner
  recordings with corrected F0 is the next step.
- **Held-out data: one set, silver labels.** The December changes were found with this benchmark
  and measured on the same 40 recordings, so the gains above are tuning-set numbers. On 16 choristers nobody tuned on
  (2026-12-25, [report](holdout-csd.json), [docs/79](../79-IMPROVEMENT-LOOP.md) section 3) the live gain is 2.8 points
  (94.7 % against 91.9 %) and the centred accuracy is 0.8 points lower than before (97.5 % against 98.3 %). The
  reference there is two trackers agreeing, not a person's labels.
- **Noise and rooms are mixed, not recorded.** The noise sweep is
  synthetic (white and pink), and so are the devices and rooms under
  "Devices and rooms" (filters, a codec, a decaying noise tail, a gain
  control). The real-noise section adds recorded homes, streets, television
  stand-ins, a second singer, the app's piano, eight measured rooms and
  three phone bands, but each is mixed under a clean studio voice: no
  learner sang in those rooms, the measured rooms (a hotel room, offices
  and meeting rooms, RT60 1.0-1.65 s) ring longer than most furnished
  homes, and real phones' processing chains (their own gain control, noise
  suppression and codecs) are untested. Its bands are provisional until a
  room check.
- **Level:** the engine's gain at the default sensitivity is applied to
  recordings at their own level; the app's real input level depends on the
  device and its automatic gain.
- **Latency** on a phone (microphone to screen) is not measured here; only
  the reading's age (9.5 ms median) and CPU time on a desktop, throttled
  6x as a stand-in for a slow phone, are. The protocol for the phones, and
  for the app's own piano heard back through the microphone (benched in
  `qa/eval/piano-bleed.mjs`: 20 dB under the voice it is credited on none
  of its frames), is [PITCH-DEVICE-PLAN.md](PITCH-DEVICE-PLAN.md).
- **The app's own verdicts** are narrower than mir_eval's frames: the pitch
  game averages about 200 ms and calls 15 cents or less "perfect"
  (`js/pitch-game.js`), from frames that end at the moment. "The game's
  verdict" above measures whether that verdict follows the annotated voice
  (84.9 %); other modes' ±40-50 cent scores and their own smoothing are not
  benchmarked one by one, and none of this is a study of how learners hear
  the verdicts.
- **One annotator, labels seeded by pYIN** (see Against other trackers).
  There is no second F0 annotation to give a human ceiling.
- **No learned model.** pYIN and CREPE full are about half a point better on
  pitch; this detector is finer when right and cheaper. Whether a small
  learned model in the browser (CREPE tiny, or a newer one) would pay for
  itself on learners' phones, especially in noise, is open; the benchmark
  makes that comparison repeatable.

## Reproduce and gate

```sh
# data (58 MB) and its checks: see .github/workflows/pitch-benchmark.yml
node qa/eval/pitch-benchmark.mjs --data <vocadito> --out report.json --dump est.json
python3 -I qa/eval/baselines.py --data <vocadito> --est est.json --report report.json --trackers "" --out oracle.json
python3 -I qa/eval/baselines.py --data <vocadito> --trackers pyin,crepe-tiny,crepe-full,crepe-full-viterbi --paired-with est.json --out baselines.json
```

A pull request that touches the detector, the engine or the benchmark runs
the headline and the live condition on all 40 recordings and fails when, in
either, RPA, RCA or OA drop by more than 1 point, VFA rises by more than 2,
either octave rate rises by more than 0.5 or the median error by more than
2 cents, or the game's verdict by more than 1 point, against
`docs/eval/pitch-benchmark-vocadito.json`. The full run is
nightly and also fails past the 0 dB lines in Noise. An intended change
re-measures and commits a new report with its reason.
`node qa/mutate.mjs pitch` holds the benchmark's own machinery to account
(PE1-PE26: a planted counting, interval, gate, alignment, judging-moment, verdict,
noise, ablation or decoding defect must turn
`tests/node/pitch-benchmark.test.mjs` red), and the detector's stages too
(PD1-PD38, on synthetic voices in `tests/node/pitch-voices.test.mjs`), and
the corruptions (DEV1-DEV9 in `tests/node/pitch-degrade.test.mjs`).
