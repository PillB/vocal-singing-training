# Pitch detector: model card and real-singing benchmark

Status 2026-12-06: measured on main `1421c88` (detector source unchanged
since). Format after Mitchell et al., "Model Cards for Model Reporting"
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
pitch and sub-sample lag (29 constants, each explained in the source). No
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
  (`qa/eval/pitch-benchmark.mjs`). That is the estimator's accuracy, as
  mir_eval scores an offline tracker. What the screen shows at a moment is
  the frame ending there; that is measured separately ("Live alignment").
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
  for all 40 recordings from the detector's own estimates: largest
  difference from our metric code 0.0 (`oracle` in the report).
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
| RPA | 97.5 % | 96.4 % to 98.3 % |
| RCA | 98.5 % | 98.1 % to 98.9 % |
| OA | 90.4 % | 88.6 % to 91.9 % |
| VR | 99.6 % | 99.4 % to 99.7 % |
| VFA | 23.6 % | 19.8 % to 28.0 % |
| octave up / down (of frames both voiced) | 0.1 % / 0.9 % | 0.3 % to 1.9 % (down) |
| median error when right | 2.8 cents | 2.4 to 3.2 |

CPU: 0.22 ms a frame in Node 22 on an x86 CI-class core (one frame every
16.7 ms at 60 frames a second). Not yet measured on a phone.

### Against other trackers

Same 40 recordings and annotation grid. RPA counts the frames each tracker
calls voiced, as for this detector; the third column is RPA when a learned
tracker must guess on every sung frame. "Minus this app" columns are paired
differences in percentage points (cents for the error) with 95 % intervals
from the paired bootstrap over recordings. Each tracker at its default
voicing threshold (CREPE 0.21, pYIN its own HMM).

| Tracker | RPA | RPA, a guess on every sung frame | OA | OA at its best threshold | VFA | median error | RPA minus this app | OA minus this app | median error minus this app |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **This app (shipped)** | 97.5 % (96.4 % to 98.3 %) | no guess | 90.4 % | 92.6 % at 0.75 | 23.6 % | 2.8 c |  |  |  |
| pYIN (librosa) | 98.4 % (97.7 % to 98.9 %) | 98.5 % | 88.0 % | 90.8 % at 0.1 | 32.2 % | 4.1 c | +0.8 (+0.4 to +1.5) | -2.4 (-3.8 to -1.0) | +1.3 (+1.2 to +1.4) |
| CREPE tiny (weighted average, as in the paper) | 97.5 % (96.2 % to 98.5 %) | 97.5 % | 79.1 % | 91.7 % at 0.6 | 56.5 % | 5.5 c | -0.1 (-1.6 to +1.4) | -11.2 (-13.2 to -9.1) | +2.8 (+2.5 to +3.0) |
| CREPE full (weighted average, as in the paper) | 98.4 % (97.7 % to 98.9 %) | 98.4 % | 82.9 % | 92.8 % at 0.7 | 47.3 % | 4.9 c | +0.8 (-0.2 to +2.1) | -7.5 (-9.2 to -5.7) | +2.2 (+1.9 to +2.4) |
| CREPE full (Viterbi, torchcrepe default) | 98.5 % (98.0 % to 98.9 %) | 98.7 % | 87.2 % | 93.0 % at 0.7 | 34.8 % | 7.5 c | +0.9 (-0.0 to +2.1) | -3.2 (-4.7 to -1.5) | +4.8 (+4.5 to +5.0) |
| Textbook YIN (threshold 0.1) | 90.6 % (88.3 % to 92.5 %) | no guess | 88.2 % |  | 16.4 % | 7.3 c |  |  |  |

- **Pitch:** pYIN is 0.8 points better on RPA (0.4 to 1.5) and CREPE full
  about as much, though its intervals touch zero. CREPE tiny is level. On
  real singing the shipped detector is good, not the best. pYIN plays at
  home here: Vocadito's F0 was made in Tony, which starts from pYIN's
  estimate, and one annotator corrected it (Bittner et al. 2021, section
  2.2.1). Part of pYIN's lead may be that head start.
- **Precision when right:** this detector's median error is 2.8 cents,
  against 4.1 for pYIN and 4.9 to 5.5 for CREPE decoded as in the paper.
  torchcrepe's default Viterbi decoder returns a 20-cent bin plus up to
  20 cents of random dither, so its 7.5 cents is a floor set by the
  decoder, not by the network. Both decoders are shown so that the
  default's dither does not make this detector look finer than it is.
- **Silence (OA, VFA):** at the default thresholds this detector leads on OA
  by 2.4 points over pYIN and 3 to 11 over CREPE, because CREPE calls much
  of the silence voiced. That lead is a threshold choice, not a better
  detector. At each tracker's best threshold on this data, OA is 92.6 %
  here (MIN_CLARITY 0.75, every second frame), 90.8 % for pYIN, 91.7 % for
  CREPE tiny and 92.8 % to 93.0 % for CREPE full. Picking a threshold on
  the test set flatters every tracker the same way.
- **Cost:** wall time for all 40 recordings on a shared 4-core container
  with two baseline runs at once, so read the ratios, not the seconds:
  pYIN 108 s (hop 256 samples), CREPE tiny 163 s and CREPE full 2040 s
  (Viterbi 2215 s) at a 10 ms hop, this detector about 31 s at the
  annotations' 5.8 ms. CREPE full is 89 MB of weights; it does not fit a
  live loop on a low-end phone.

### Live alignment

With the frame ending at the moment instead of centred on it, RPA is 81.9 %
(79.3 % to 84.5 %) and the median error 12.3 cents. Half a frame is 23 ms; in
vibrato (5-6 cycles a second, ±50-100 cents) and at note changes, the
reading on screen trails the voice by that much. A ±40-cent note score over a
held note is barely affected; a moment-by-moment trace is.

### By pitch band

| Band | voiced frames | RPA | VR | octave down | median error |
| --- | --- | --- | --- | --- | --- |
| under 160 Hz | 23878 | 97.5 % | 99.3 % | 0.2 % | 3.9 c |
| 160-320 Hz | 57820 | 97.2 % | 99.7 % | 1.4 % | 2.6 c |
| 320-640 Hz | 11268 | 99.3 % | 99.8 % | 0.1 % | 1.8 c |
| 640 Hz and up | 0 | not in the data | | | |

### Noise

Noise added at a signal-to-noise ratio measured against the sung frames only.

| Noise | SNR | RPA | VR | wrong note (of answered) | octave down | OA |
| --- | --- | --- | --- | --- | --- | --- |
| white | 20 dB | 97.2 % | 98.9 % | 1.7 % | 0.6 % | 93.5 % |
| white | 10 dB | 90.1 % | 92.2 % | 2.3 % | 1.2 % | 91.9 % |
| white | 0 dB | 20.9 % | 24.8 % | 15.6 % | 14.7 % | 47.8 % |
| pink | 20 dB | 97.3 % | 99.1 % | 1.8 % | 0.6 % | 93.2 % |
| pink | 10 dB | 91.6 % | 94.0 % | 2.5 % | 0.9 % | 92.4 % |
| pink | 0 dB | 35.2 % | 40.7 % | 13.5 % | 9.1 % | 57.1 % |

At 0 dB the detector names a wrong note on 13-16 % of the frames it
answers, most of them an octave down, instead of saying nothing.

### Ablations

Paired difference against the shipped detector, in percentage points (cents
for the median), with its 95 % interval. Every second annotation frame.

| Stage removed or changed | RPA | OA | VFA | octave down | median error (cents) |
| --- | --- | --- | --- | --- | --- |
| no odd-harmonic octave-down rule | +0.3 (-0.0 to +0.7) | +0.2 (-0.0 to +0.5) | +0.0 (+0.0 to +0.0) | -0.4 (-0.8 to -0.1) | -0.00 (-0.01 to +0.00) |
| no spectral line check on an octave down | -0.0 (-0.1 to +0.0) | -0.0 (-0.1 to +0.0) | +0.0 (+0.0 to +0.0) | +0.1 (+0.0 to +0.1) | +0.00 (+0.00 to +0.01) |
| no spectral check on a candidate (FUND_REL) | +0.0 (+0.0 to +0.0) | +0.0 (+0.0 to +0.0) | +0.0 (+0.0 to +0.0) | +0.0 (+0.0 to +0.0) | +0.00 (+0.00 to +0.00) |
| no aperiodicity test (APER_C x100) | -0.0 (-0.1 to +0.0) | -0.0 (-0.0 to +0.0) | +0.0 (+0.0 to +0.0) | -0.0 (-0.0 to +0.0) | +0.00 (-0.00 to +0.00) |
| no fast-pitch guards (HI_MIN_BEST, APER_CAP) | -0.0 (-0.1 to -0.0) | -0.4 (-0.5 to -0.3) | +1.1 (+0.8 to +1.5) | -0.0 (-0.0 to -0.0) | -0.00 (-0.00 to +0.00) |
| no mains-hum rule | +0.0 (+0.0 to +0.0) | -0.0 (-0.0 to -0.0) | +0.0 (+0.0 to +0.1) | +0.0 (+0.0 to +0.0) | +0.00 (+0.00 to +0.00) |
| no sub-sample lag (rounded to the sample) | -0.0 (-0.1 to +0.0) | +0.0 (-0.0 to +0.0) | -0.0 (-0.1 to -0.0) | -0.0 (-0.0 to +0.0) | +0.98 (+0.77 to +1.18) |
| MPM K 0.9 -> 0.8 | -0.3 (-0.8 to +0.2) | -0.1 (-0.5 to +0.2) | -0.1 (-0.2 to -0.1) | -0.1 (-0.3 to -0.0) | +0.01 (-0.00 to +0.02) |
| MPM K 0.9 -> 0.95 | -0.2 (-0.9 to +0.3) | -0.1 (-0.6 to +0.2) | +0.1 (+0.0 to +0.1) | +0.3 (+0.0 to +0.8) | -0.01 (-0.01 to +0.00) |

Read with care: the stages were written for conditions this data barely has
(a phone's low cut, mains hum, whistles, speech). On clean real singing:

- the fast-pitch guards earn their place (1.1 points fewer false alarms), and
  so does the sub-sample lag (1 cent finer);
- the odd-harmonic octave-down rule **costs** 0.4 points of octave-down
  errors (interval -0.8 to -0.1): it takes real voices an octave down that
  it should not;
- the other rules make no measurable difference here. That is not evidence
  that they are useless, only that this data cannot show their value. They
  need recordings with the conditions they were written for.

### Voicing threshold

| MIN_CLARITY | RPA | VR | VFA | OA |
| --- | --- | --- | --- | --- |
| 0.35 | 97.7 % | 99.8 % | 33.7 % | 87.0 % |
| 0.45 | 97.7 % | 99.8 % | 28.5 % | 88.8 % |
| 0.55 (shipped) | 97.6 % | 99.6 % | 23.7 % | 90.3 % |
| 0.65 | 97.2 % | 99.1 % | 18.9 % | 91.7 % |
| 0.75 | 96.0 % | 97.8 % | 14.1 % | 92.6 % |
| 0.85 | 92.3 % | 93.5 % | 8.4 % | 92.1 % |

OA would peak near 0.75, at the cost of 1.8 points of voicing recall: a
learner would see "no pitch" on more frames they sang. For a trainer the
missed frame costs more than the false alarm, most of which sit next to
singing (below), so 0.55 stays. This is a trade-off, recorded, not a defect.

### Where the false alarms are

| Distance from the nearest sung frame | unvoiced frames | answered | VFA | share of all false alarms |
| --- | --- | --- | --- | --- |
| 0 ms to 23 ms | 7560 | 5200 | 68.8 % | 46.1 % |
| 23 ms to 100 ms | 18369 | 5063 | 27.6 % | 44.9 % |
| 100 ms and beyond | 21887 | 1009 | 4.6 % | 9.0 % |

Nine in ten false alarms are within 100 ms of singing: half a 46 ms window
still holds the voice, and onsets, releases and annotators' voicing edges do
the rest. In silence or breath more than 100 ms from singing the false-alarm
rate is 4.6 %.

### Worst recordings

| Recording | singer | language | RPA | VFA | OA |
| --- | --- | --- | --- | --- | --- |
| vocadito_29 | S23 | French | 90.2 % | 64.7 % | 74.2 % |
| vocadito_34 | S27 | English | 85.5 % | 52.8 % | 75.3 % |
| vocadito_24 | S19 | French | 98.4 % | 47.8 % | 82.0 % |
| vocadito_30 | S24 | French+English | 95.8 % | 32.5 % | 82.9 % |
| vocadito_26 | S21 | French | 95.5 % | 40.1 % | 83.4 % |

## Factors, limits and what this does not show

- **Not the deployment population.** Vocadito has one Spanish recording, no
  child, no frame at or above 640 Hz (no high soprano or whistle register),
  and no singer on the app's own microphones in the app's rooms. The app's
  learners are mostly untrained Spanish speakers on phones. Andrew Ng's rule
  applies: the dev set must look like deployment. A consented set of learner
  recordings with corrected F0 is the next step.
- **Noise is synthetic** (white and pink). Real rooms (fans, traffic,
  television, reverberation) and phone automatic gain control are untested
  here.
- **Level:** the engine's gain at the default sensitivity is applied to
  recordings at their own level; the app's real input level depends on the
  device and its automatic gain.
- **Latency** on a phone (microphone to screen) is not measured here; only
  the algorithmic half-frame and Node CPU time are.
- **Not the app's own verdicts.** mir_eval counts a frame right within 50
  cents. The pitch game averages about 200 ms and calls 15 cents or less
  "perfect" (`js/pitch-game.js`), from frames that end at the moment.
  Verdicts at that width and alignment are not benchmarked here; the
  live-alignment result above says they will be harder.
- **One annotator, labels seeded by pYIN** (see Against other trackers).
  There is no second F0 annotation to give a human ceiling.
- **No learned model.** pYIN and CREPE full are about 1 point better on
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
the headline on all 40 recordings and fails when RPA, RCA or OA drop by more
than 1 point, VFA rises by more than 2, either octave rate rises by more than
0.5 or the median error by more than 2 cents, against
`docs/eval/pitch-benchmark-vocadito.json`. An intended change re-measures and
commits a new report with its reason. The full run is nightly.
`node qa/mutate.mjs pitch` holds the benchmark's own machinery to account
(PE1-PE13: a planted counting, interval, gate, alignment, noise, ablation or
decoding defect must turn `tests/node/pitch-benchmark.test.mjs` red).
