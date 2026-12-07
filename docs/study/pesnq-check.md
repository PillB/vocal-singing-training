# A first outside check of a scorer: the app against 5 expert judges (PESnQ)

**Version 1.0.0** · pre-registered 7 December 2026 · script:
`qa/eval/pesnq-check.mjs` · tests: `tests/node/pesnq-check.test.mjs`

## Pre-registration (written and committed before any correlation was computed)

**Question.** Does the app's own pitch scoring rank singers in the same order
as expert listeners? No score of the app has ever been compared with a human
judgement (Dec 7 review: "No score has been checked against a teacher").

**Data.** PESnQ (Gupta, Li & Wang, *Perceptual Evaluation of Singing
Quality*, APSIPA ASC 2017; extended in APSIPA Trans. SIP 7:e11, 2018), the
public release at
[chitralekha18/PESnQ_APSIPA2017](https://github.com/chitralekha18/PESnQ_APSIPA2017),
commit `4a4697a407631d88af2feb73b5f05de3c2f4f243`: 20 singers "from poor to
professional", 10 singing "Edelweiss" (4 segments each) and 10 "I have a
dream" (8 segments each), mono 16 kHz, plus one professional reference singer
(MCUR) for both songs. Five professional musicians rated each singer's
overall singing quality from 1 to 5; the paper reports a mean inter-judge
Pearson correlation of 0.82. The recordings are not copied into this
repository: the release licenses its code (GPL-3.0), not explicitly its audio.

**Scorer under test.** The app's code, unchanged:
`VTPitchUtils.detectPitch` on 2048-sample frames at 48 kHz, 60 a second, and
`VTPitchGame.tick`, whose in-zone share (perfect or good: within 35 cents of
the target after its 200 ms centring, with its 6-cent hysteresis) is the
accuracy a learner sees.

**What is ours, not the app's.** The app has no song-level scoring, so the
target of each frame is the reference singer's pitch at the matching moment.
The matching moment is found by dynamic time warping of the two recordings'
MFCCs (12 coefficients, 26 mel bands from 80 to 7,600 Hz, cepstral mean
normalised per file), that is, by *what* is sung and not at what pitch, as
Gupta et al.'s own framework aligns singers. Every frame of the singer with
a pitch is then compared with the reference frames matched to it that have a
pitch: the signed difference, octave-folded exactly as the app folds it (so a
man singing a woman's line an octave down is not wrong), feeds the app's
game. DTW steps (1,1), (1,0), (0,1), inside a band of 20 % around the
diagonal. Audio: 16 kHz upsampled 3x with a Kaiser-windowed sinc (145 taps,
cut-off 7.2 kHz, beta 8.6), peak-normalised to −3 dBFS. A segment with fewer
than 20 voiced frames, in the singer's take or the reference's, is skipped
and counted.

*Why MFCCs and not the pitch contours, decided before any real data were
read.* The first draft aligned the pitch contours themselves (Molina et al.,
ICASSP 2013). On synthetic singers (`tests/node/pesnq-check.test.mjs`) that
alignment gave a singer a whole semitone sharp an in-zone share of 0.12,
above zero, because the melody's semitone steps (E-F, B-C) let the warp
match a sharp E to the reference's F; MFCC alignment gives that singer 0.00,
40 cents sharp 0.25, 20 cents sharp 1.00. Pitch-contour DTW stays as a
secondary bracket.

**Primary analysis.** Pearson r between each singer's in-zone share (pooled
over their segments, time-weighted) and the mean of the 5 judges' overall
ratings, n = 20, with a Fisher-z 95 % interval; Spearman's rho beside it
(Bonett-Wright interval).

**Human benchmark, computed from the same file.** The mean pairwise Pearson
r between judges (the paper's 0.82), each judge against the mean of the other
four (the fair comparison for a score set against a mean of judges), and the
judges' ICC(2,1).

**Secondary (all reported, whatever they show).**

1. The same correlation against the judges' mean *pitch* (intonation) rating:
   the construct the app measures; the overall rating also covers voice
   quality, rhythm and pronunciation.
2. Pitch-contour DTW instead of MFCC DTW: the optimistic bracket (it can warp
   a wrong note onto a reference note that happens to match).
3. Time-proportional alignment: the pessimistic bracket (any tempo change
   moves every later note).
4. The "perfect" (15-cent) share instead of the in-zone share.

**Controls.**

- *Wrong reference* (negative): each segment aligned to the reference's next
  segment. If it correlates with the judges about as well as the right one,
  something other than matching the melody (a singer's steadiness, their
  voice) is doing the work.
- *Voicing rate alone* (negative): the share of frames with any pitch. If it
  correlates as well as the score, the score adds nothing.
- *Reference against itself* (positive): must score near 100 %.

**Interpretation rule, fixed now.** The app is "comparable to one judge" if
the 95 % interval of r(app, judges' mean) reaches the mean leave-one-judge-out
r; "below one judge" if its upper bound does not; the check is
"uninformative" if the wrong-reference control's r is within 0.1 of the
primary's. No result here validates the app for Peruvian beginners on phones:
these are 20 singers of mixed skill from a Singapore university lab's
dataset, singing in English, against one professional.

**Subgroups.** Reported per [the subgroup list](subgroups.md); PESnQ records
none of the five dimensions, and the result says so for each.

**Deviations.** Any change to the plan after the run is listed under
"Deviations" below with its reason; the frozen `PLAN` in the script is the
record.

## Results

Run on 7 December 2026, `node qa/eval/pesnq-check.mjs`; the full output,
with the hash of every file read, is
[`qa/eval/results/pesnq-check.json`](../../qa/eval/results/pesnq-check.json).
All 120 segments were scored (none skipped). Singers appear there as S01 to
S20, not by the dataset's initials.

**Verdict (pre-registered rule): below one judge.**

| | r (95 % CI) | rho (95 % CI) |
|---|---|---|
| **Primary**: app in-zone share vs judges' mean overall rating, n = 20 | **-0.01** (-0.45 to 0.43) | -0.30 (-0.66 to 0.17) |
| Human benchmark: each judge vs the mean of the other four | 0.88 (mean of 5) | |
| Human benchmark: judges pairwise (the paper's 0.82) | 0.82 (range 0.68 to 0.94) | |
| Secondary 1: vs the judges' mean pitch rating | -0.09 (-0.52 to 0.36) | -0.37 (-0.71 to 0.10) |
| Secondary 2: pitch-contour DTW (optimistic bracket) | -0.01 (-0.45 to 0.43) | 0.12 (-0.35 to 0.53) |
| Secondary 3: time-proportional map (pessimistic bracket) | -0.03 (-0.46 to 0.42) | -0.26 (-0.64 to 0.21) |
| Secondary 4: "perfect" (15 c) share | -0.03 (-0.47 to 0.42) | -0.37 (-0.71 to 0.10) |
| Control: wrong reference | -0.32 (-0.67 to 0.14) | -0.36 (-0.70 to 0.11) |
| Control: voicing rate alone | 0.58 (0.19 to 0.81) | 0.76 (0.42 to 0.91) |
| Control: reference against itself (in-zone share) | 1.00 and 1.00 | |

In words: the app's score, r = -0.01 (95 % CI -0.45 to 0.43), does not track
the judges at all, while the judges agree with each other (mean pairwise r =
0.82, exactly the paper's figure, so the ratings were read correctly; ICC(2,1)
0.75, 0.56 to 0.88). The interval's upper bound, 0.43, is far below the 0.88
a single judge reaches against the others, so by the rule fixed in advance the
app is **below one judge**. The check is not "uninformative": the
wrong-reference control (-0.32) is 0.31 away from the primary. Every bracket
and the stricter "perfect" share agree. Against each judge separately, the
app's r averages -0.01.

**What went wrong, found after the run.** Not the pipeline: the reference
scores 100 % against itself, and only 1 % to 5 % of a singer's voiced frames
met no voiced target. The cause is the key. PESnQ singers sang without
accompaniment, so each chose their own key, and 16 of the 20 sang more than a
semitone away from the reference's (median 219 cents; one about 6 semitones).
Their intervals can be right while every note is "wrong" in absolute terms,
and the app's game, which compares each note with an absolute target, gives
them nearly nothing: the median singer's in-zone share is 0.05. Nothing
suggests the judges penalised the key: their rating does not follow how far
a singer's key is from the reference's (r = 0.11, -0.35 to 0.53, below). Gupta et al. (2018)
say so directly: absolute pitch distance "will penalise key transposition,
although key transposition is allowed in case of singing without background
accompaniments", which is why their own features subtract the median pitch.
The pre-registration missed this.

What this does and does not say about the app. In the app the piano plays
the targets, so an absolute target is the right construct there, and this
check could not test that case. What it does show: a learner who sings a phrase in tune but in a
different key (common in beginners who lose the reference note) would get
the same near-zero score, with no hint that the problem is the starting note
and not the intervals.

### Exploratory, post hoc (not part of the verdict)

Added after the results above were seen, so it generates a hypothesis and
proves nothing: the same data cannot confirm it. Each singer's key, the
circular mean of all their matched deviations (on a 1,200-cent circle), was
removed from every frame before the app's game, as Gupta et al. remove the
median.

| Post hoc | r (95 % CI) | rho (95 % CI) |
|---|---|---|
| Key removed: vs judges' mean overall rating | 0.86 (0.67 to 0.94) | 0.83 (0.56 to 0.94) |
| Key removed: vs judges' mean pitch rating | 0.90 (0.76 to 0.96) | 0.85 (0.61 to 0.95) |
| Key removed, wrong reference (control) | 0.36 (-0.10 to 0.69) | 0.25 (-0.23 to 0.63) |
| Distance of the singer's key from the reference's | 0.11 (-0.35 to 0.53) | 0.02 (-0.43 to 0.46) |

With the key removed, the app's game gives r = 0.86 (95 % CI 0.67 to 0.94)
with the judges, an interval that reaches the 0.88 of a single judge. The
wrong-reference control stays low, so the score still needs the right
melody. It correlates 0.69 with the voicing rate; holding the voicing rate
constant leaves a partial r of about 0.77 (from the rounded values above),
so most of it is not just "kept singing". Reasons not to act on 0.86 alone:
the key correction was chosen after seeing the data; n = 20; one song pair,
unaccompanied takes from one lab's dataset, not beginners on phones in Peru; and
removing the key also forgives a learner who ignores the note the app plays,
which a teacher would correct. The test of this hypothesis is new data with
a fixed rule: the pilot's labelled clips (docs/study/labelling-guide.md),
scored both ways, with the key-removed version named as primary before any
rating is seen.

**Subgroups.** Not recorded for any of the five dimensions (sex, age band,
phone tier, browser family, SNR class): PESnQ records none of them, and the
result file says so for each (`subgroups`, checked by
`qa/eval/subgroups.mjs`).

## Deviations

1. **Post hoc key analysis added** (the section above, and the
   `exploratory` block and the `keyOffsetCents`, `inZoneKeyNormalised`,
   `inZoneKeyNormalisedWrongRef` fields of the result file), after the
   primary was seen to be null, to find out why. It does not change the
   verdict, which stays on the frozen primary.
2. **`targetless` filled in.** The pre-registered result file had a
   `targetless` field that the first run left empty (a reporting bug: the
   pooled score did not count the singer's voiced frames). It now holds the
   share of voiced frames with no voiced target. No pre-registered number
   changed: the re-run reproduced every one to the third decimal.
3. **A wording error corrected.** The pre-registration called the singers
   "Singaporean"; the papers do not say where the singers come from, only
   that the authors are at the National University of Singapore, and not
   what device or room was used. The caveat, and the result file's notes on
   why phone tier and SNR class are not recorded, no longer say otherwise.

The frozen `PLAN` (version 1.0.0) is unchanged; the test fails if it changes.
