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
these are 20 Singaporean singers of mixed skill in English, studio-recorded,
against one professional.

**Subgroups.** Reported per [the subgroup list](subgroups.md); PESnQ records
none of the five dimensions, and the result says so for each.

**Deviations.** Any change to the plan after the run is listed under
"Deviations" below with its reason; the frozen `PLAN` in the script is the
record.

## Results

*Not yet run.*

## Deviations

None yet.
