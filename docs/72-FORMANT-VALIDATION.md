# The formant reader on real voices (Hillenbrand et al. 1995)

Asked by the outside audit of PR #67 (Clase 2), ask 2: the LPC formant reader
behind I to A (s34) and twang (s35) had only been tested on synthetic vowels
([65-CLASS-2-INTERMEDIATE.md](65-CLASS-2-INTERMEDIATE.md) §9 and §10). This
note runs the app's own reader on recorded voices whose formants were
measured by experts, reports its error by group and by pitch, and re-derives
from that error what the two lessons' formant thresholds can decide. Measured
on 2026-12-07; revised the same day after an independent review (the two
sides of I to A's cut kept apart, intervals on every figure, the reader's
hash narrowed to the reader, the lessons' rules checked against the
lessons, the 300 Hz gate tried on labelled synthetic voices).

- Tool: `qa/formant-validation.mjs` (run by hand with the corpus; skipped
  without it, so CI never downloads anything).
- Numbers: `data/formant-validation-h95.v1.json` (aggregates only, no audio,
  no per-token values; written by the tool, never by hand).
- Check: `tests/node/formant-validation.test.mjs` holds every table below to
  that file cell for cell; holds the file to the reader the app ships (the
  SHA-256 of the reader's own source, `lpcTables()` and `formants()` in
  `js/scenes/resonance.js`) and to the lessons' rules (their thresholds, and
  their decisions on a grid of readings, from `vowel-bridge.js` and
  `twang-compare.js` themselves); and tests the tool's own steps.

Every number here is an acoustic estimate compared with another acoustic
estimate (§11); none measures the vocal tract, and none is a verdict on a
singer. Percentages carry 95 % intervals: Wilson's where each speaker gives
one case, a speaker-clustered bootstrap (2000 resamples, seeded) where a
speaker gives several pairs.

## 1. Answer in short

- **The reader is precise where it finds the right peak.** Median error
  1.0–1.9 % for F1 and F2 in every group and pitch band; p90 5.4–6.7 % for
  F1 up to 300 Hz (§4).
- **Its failures are gross, not noise, and they have a cause.** On open
  vowels it reads F3 as F2 when F1 and F2 are close: 31 % (24–38) of
  open-vowel tokens whose F2 is under 1.65 times F1, 4 % (2–12) of those at
  2.0 times or more. Spanish men's /a/ sits at 2.1–2.2 (Chládková, Escudero
  & Boersma 2011), American /ɑ/ mostly below 1.8. And it reads nothing on an
  /i/ whose F2 is over 3000 Hz, where it stops looking: 29 of the 46
  children's /i/, no man's or woman's (§4).
- **I to A's cut (F2 falls at least 27 %, ln 0.32): keep it.** Each side of
  the cut is judged on its own pairs' errors (§5):
  - *The E side binds, and 0.32 clears it.* The cut must be at least
    0.306 / 0.303 / 0.301 (≤ 150 / 150–250 / 250–300 Hz) for a Spanish E as
    open as ln 0.285 to pass at most 10 % of the time. That is consistent
    with 0.32 at ≤ 150 Hz (95 % interval 0.303–0.350; 7 % of resamples put
    the edge past 0.32) and at 150–250 Hz (0.299–0.309; none), and **not
    determinable at 250–300 Hz** (16 speakers; 0.288–0.401; 30 %).
  - *The A side has no 90/10 cut at 150–250 Hz with this reader.* 18 % of
    the /ɑ/ and /ʌ/ pairs there are F3-for-F2 errors, so the edge that
    passes 90 % of a Spanish A is ln −0.20 (−0.28 to 0.00): no cut does it.
    At ≤ 150 and 250–300 Hz the edge is 0.39–0.40, but its interval reaches
    below zero.
  - *Lowering the cut would not rescue the A.* At 150–250 Hz a Spanish A
    read with these errors passes 81 % (73–89) at 0.32 and 82 % (74–89) at
    0.26: the misses sit far below any cut. Meanwhile a low-tail E passes 3 %
    at 0.32, 13 % at 0.30 and 54 % at 0.28.
  - *For an A spaced like Spanish /a/* (F2 at least 2.0 times F1), the edge
    is 0.40–0.43 in every band and the misses nearly vanish, on 8–27 pairs.
- **Twang's drop (F1 or F2 26 % under the neutral's, ln 0.3) never fires on
  measurement error, on either formant**: no pair's error reached −0.3 on F1
  or on F2 in any band (1434 F1 and 1439 F2 pairs). Only near the threshold did a read
  drop cross it where the hand's did not: 4 pairs on F1, 7 on F2 (§6). But
  the check caught only 30 % (16–48), 32 % (23–43) and 15 % (6–32) of /i/
  takes after an /eɪ/ (≤ 150 / 150–250 / 250–300 Hz), and left 20 % and
  41 % of /i/ takes from 150 Hz up unchecked (no reading). Even the hand
  values would catch only 48–51 %: the rule, not the reader, limits it.
- **The 300 Hz gate and twang's F1 line from C4 up are not validated on real
  voices.** The corpus has 10 tokens above 300 Hz and 27 /eɪ/→/i/ pairs at
  250–300 Hz (9 women's, 18 children's), all speech, not singing.
  **Labelled synthetic voices** (each speaker's measured formants at set
  pitches, §7) read far better than the recordings at the speakers' own
  pitch (F2 gross 0.6 % against 5.5 %), so they are a best case. Even so,
  with women's formants the E side's edge is 0.307 at C4
  (262 Hz), 0.316 at D4 (294 Hz) and 0.34–0.35 from E4 (330 Hz) up: the F2
  rule holds at C4, is marginal at D4 and fails above, so the 300 Hz gate
  sits about where it should. With men's formants sung at C4 (a tenor's
  case, not the lessons' C3–E3) it already fails (0.333). Twang's F1 line
  at C4 catches 15 % (7–28) of the women's synthetic /i/ takes as read, and
  73 % with their true formants: the reader, not the line, limits it.
- **A candidate reader** (not shipped, §8): the LPC envelope evaluated
  inside the unit circle (McCandless 1974) and F2 searched up to 3600 Hz only
  when F1 is under 500 Hz. Gross F2 errors 5.5 → 1.0 % of all tokens, /i/
  read 79 → 96 %, the A side's edge 0.39 in every band, /ɑ/ opened at
  150–250 Hz 59 → 93 %. Its costs: it credits more American /ɛ/ as an
  opening (19 → 27 % at 150–250 Hz, 16 → 24 % at 250–300 Hz) and /æ/
  (1 → 5 %), because it reads more bright /i/ whose fall to /ɛ/ is truly
  past the cut (36 % by hand); the E side's edge stays 0.297–0.305. The
  first version's ceiling at 3600 Hz for every vowel cost more: gross F2
  errors 1.0 → 1.7 %, F3 read as F2 where the shipped reader abstained.
- **At 44.1 kHz** the shipped reader reads women's open back vowels worse (F2 gross
  11.4 % against 7.9 % at 48 kHz), and I to A's /ɑ/ is opened in 48 %
  (38–59) of pairs at 150–250 Hz against 59 % (48–69): the same voice reads
  differently with the device's rate. The E side's edge does not move
  (0.305–0.310), so the cut holds at either rate. The candidate takes
  women's F2 gross to 3.5 % and that /ɑ/ to 84 % (74–90) (§9).

## 2. The data and its terms

Hillenbrand, J., Getty, L. A., Clark, M. J. & Wheeler, K. (1995). Acoustic
characteristics of American English vowels. *JASA* 97(5), 3099–3111,
doi:10.1121/1.411872. 45 men, 48 women and 46 children (27 boys, 19 girls),
12 vowels in /hVd/ words (heed, hid, hayed, head, had, hod, hawed, hoed,
hood, who'd, hud, heard): 1668 tokens, 16 kHz 16-bit WAV. `bigdata.dat`
gives F0 and F1–F3 at each vowel's steady state (and F1–F3 every 10 % of the
vowel); `timedata.dat` gives the vowel's start and end and the steady-state
time from two judges. The authors measured "formant contours for F1-F4 …
from LPC spectra using a custom interactive editing tool", at a time "judged
by visual inspection to be maximally steady" (abstract). The reference is
therefore an expert-edited LPC track, the usual reference for formant
trackers, not the vocal tract's true resonances (§11).

Where it came from: the author's site (homepages.wmich.edu/~hillenbr)
answered 502 through this machine's proxy. The same archive,
`h95-alldata.zip` (SHA-256 `2560548591e3a726c88549b6dc9d226995616c26874d601c69fee8b9eee9d730`),
is in Santiago Barreda's repository github.com/santiagobarreda/hillenbrand_et_al_1995,
whose README says it is "Hosted with permission from Jim Hillenbrand"; the
repository is MIT-licensed (Barreda 2024) and the data files say "(c) 1995
James Hillenbrand". We use it for validation only, cite it, and commit only
aggregate statistics: no audio, no per-token values. The audio stays outside
the repository.

To reproduce: download the zip, unzip it into a folder, unzip `men.zip`,
`women.zip` and `kids.zip` into `men/`, `women/` and `kids/` there, then

```sh
node qa/formant-validation.mjs --data <folder> --candidate <patched resonance.js> \
  --alt-sr 44100 --synth --out data/formant-validation-h95.v1.json   # 10–40 minutes
node qa/formant-validation.mjs --markdown data/formant-validation-h95.v1.json   # the tables below
```

The candidate is `js/scenes/resonance.js` with the diff in §8. The summary
records the hash of the reader's own source (from `/* —— Vowel formants
(LPC), approximate —— */` to `/* —— Take capture`): an edit to the s20
scenes in the same file leaves it alone, while a change to the reader turns
the test red until the run is repeated.

## 3. Method: the reader fed as the lessons feed it

- **Rate and frame.** Each file is resampled to 48 kHz (Blackman-windowed
  sinc, 24 zero crossings, flat within 0.01 % to 6 kHz; the reader looks
  below 4.8 kHz) and cut into the engine's 2048-sample frames
  (`js/practice-engine.js` `frameSize`: 42.7 ms), one screen refresh
  (1/60 s, 800 samples) apart, handed to `resonanceKit.formants` as a
  Float32Array with no window, as the analyser hands its buffer over. The
  reader itself decimates by 4 (12 kHz), applies pre-emphasis 0.97 and a
  Hamming window, fits LPC of order 12, and takes F1 as the first envelope
  peak at 200–1100 Hz and F2 as the first at max(550 Hz, F1 + 180 Hz) to
  3000 Hz, each with at least 1.5 dB of prominence. §9 repeats the run at
  44.1 kHz (decimation to 11 025 Hz).
- **Where.** Frame 0 is centred on the steady state (the two judges' mean);
  up to four frames each side whose centre lies inside the vowel. "Frame" is
  frame 0's reading; "median" is the median of the readings when there are at
  least three (I to A's `minReadings`). The lessons take medians too, over
  more frames (§11).
- **Error.** |read − hand| in Hz and in % of the hand value, over the tokens
  read; "read %" is the share with a reading; "gross" is a reading more than
  ln 0.2 (about 18–22 %) off, another peak rather than a bias. Tokens with a
  hand value of 0 ("not measurable") are left out (10 F2 values).
- **Bands** are the hand F0 at the steady state, upper edges inclusive:
  ≤ 150, 150–250, 250–300 (the last the lessons read formants in), > 300. A
  pair is one speaker's two tokens, banded by the higher of their two F0s.
- **The lessons' rules** are re-implemented in the tool with their
  thresholds as parameters, so a tighter cut can be weighed. At the lessons'
  values the test holds them to the lessons' own code: I to A's opening is
  `vowel-bridge.js` `repFacts(...).found` on breaths whose F2 falls by ln
  −0.2 to 0.6 around the cut, and twang's frame and verdict are
  `formantRead` and `vowelMoved` on a grid (50 frames; 784 neutral and
  take medians around the drop and the line). The one
  difference is stated: twang asks 8 readings of a take (`MIN_FORMANT`),
  the 9 frames around a steady state give 3 or more, so the tool asks 3.
- **Uncertainty.** One pair per speaker (an outcome of /i/ → /ɑ/, a twang
  verdict): Wilson's 95 % interval. Pairs pooled over vowels (an edge, a
  pass share): 2000 bootstrap resamples of speakers, each with all their
  pairs, because the pairs that share one speaker's /i/ are not
  independent; the intervals are the 2.5th and 97.5th percentiles.

## 4. The reader's error

By group, median of the frames around the steady state:

<!-- fv-table: errors-group -->

| Group | Tokens | F1 read % | F1 median Hz | F1 p90 Hz | F1 median % | F1 p90 % | F2 read % | F2 median Hz | F2 p90 Hz | F2 median % | F2 p90 % | F2 gross % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Men | 540 | 100 | 10 | 24 | 1.9 | 5.4 | 100 | 23 | 73 | 1.5 | 5.7 | 2.6 |
| Women | 576 | 98 | 10 | 37 | 1.8 | 6.6 | 99 | 23 | 155 | 1.3 | 11.8 | 7.9 |
| Children | 552 | 90 | 11 | 46 | 1.7 | 6.6 | 90 | 23 | 103 | 1.2 | 5.6 | 5.9 |

By F0 band, the same reading:

<!-- fv-table: errors-band -->

| F0 band (Hz) | Tokens | F1 read % | F1 median Hz | F1 p90 Hz | F1 median % | F1 p90 % | F2 read % | F2 median Hz | F2 p90 Hz | F2 median % | F2 p90 % | F2 gross % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ≤ 150 | 442 | 100 | 10 | 24 | 1.8 | 5.4 | 100 | 22 | 69 | 1.5 | 5.7 | 2.5 |
| 150–250 | 1028 | 95 | 11 | 40 | 1.8 | 6.7 | 96 | 23 | 113 | 1.2 | 7.1 | 6.6 |
| 250–300 | 188 | 91 | 10 | 32 | 1.7 | 5.4 | 92 | 26 | 120 | 1.5 | 8.8 | 7.1 |
| > 300 | 10 | 90 | 9 | 14 | 1.1 | 2 | 90 | 13 | 69 | 1 | 3.7 | 0 |

The single frame at the steady state is a little closer to the hand value
(the hand value is that instant's), with the same gross errors:

<!-- fv-table: errors-group-frame -->

| Group | Tokens | F1 read % | F1 median Hz | F1 p90 Hz | F1 median % | F1 p90 % | F2 read % | F2 median Hz | F2 p90 Hz | F2 median % | F2 p90 % | F2 gross % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Men | 540 | 100 | 9 | 22 | 1.6 | 5.1 | 100 | 18 | 62 | 1.2 | 4.5 | 3.3 |
| Women | 576 | 97 | 9 | 35 | 1.7 | 6 | 97 | 17 | 141 | 1.1 | 8.7 | 7.9 |
| Children | 552 | 87 | 9 | 36 | 1.4 | 6.1 | 88 | 18 | 102 | 1 | 6 | 6.9 |

<!-- fv-table: errors-band-frame -->

| F0 band (Hz) | Tokens | F1 read % | F1 median Hz | F1 p90 Hz | F1 median % | F1 p90 % | F2 read % | F2 median Hz | F2 p90 Hz | F2 median % | F2 p90 % | F2 gross % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ≤ 150 | 442 | 100 | 8 | 22 | 1.5 | 5.1 | 100 | 19 | 61 | 1.2 | 4.4 | 3.6 |
| 150–250 | 1028 | 93 | 9 | 35 | 1.6 | 6 | 94 | 17 | 104 | 1 | 6.8 | 6.9 |
| 250–300 | 188 | 88 | 9 | 31 | 1.5 | 5.6 | 89 | 17 | 133 | 1 | 7.1 | 7.9 |
| > 300 | 10 | 80 | 6 | 12 | 0.8 | 1.7 | 80 | 18 | 55 | 1.2 | 2.6 | 0 |

By vowel (median reading; the candidate columns are §8's reader):

<!-- fv-table: errors-vowel -->

| Vowel | F1 read % | F1 median % | F1 p90 % | F2 read % | F2 median % | F2 p90 % | F2 gross % | Candidate F2 read % | Candidate F2 p90 % | Candidate F2 gross % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| /i/ heed | 79 | 2.4 | 7.9 | 79 | 0.6 | 2.2 | 0 | 96 | 2.6 | 0 |
| /ɪ/ hid | 100 | 2.2 | 6.7 | 100 | 1 | 3.1 | 0 | 100 | 3.4 | 0 |
| /eɪ/ hayed | 99 | 2.1 | 6.5 | 99 | 1 | 2.6 | 0 | 99 | 2.6 | 0 |
| /ɛ/ head | 100 | 1.5 | 3.6 | 100 | 0.9 | 3.6 | 0 | 100 | 3.6 | 0 |
| /æ/ had | 100 | 1.5 | 4.6 | 100 | 0.9 | 2.4 | 0 | 100 | 2.5 | 0 |
| /ɑ/ hod | 92 | 1.6 | 7.9 | 93 | 1.7 | 76.7 | 14.2 | 97 | 5.8 | 3 |
| /ɔ/ hawed | 94 | 1.5 | 6.9 | 95 | 2.3 | 140.2 | 24.8 | 98 | 8.9 | 6 |
| /o/ hoed | 96 | 1.7 | 4.9 | 96 | 1.5 | 6.7 | 6.8 | 99 | 6.4 | 1.5 |
| /ʊ/ hood | 99 | 2.1 | 6.3 | 99 | 2.5 | 6.9 | 2.2 | 100 | 6.5 | 0 |
| /u/ who'd | 97 | 1.9 | 5.8 | 98 | 1.7 | 10 | 7.4 | 99 | 6.2 | 1.5 |
| /ʌ/ hud | 96 | 1.7 | 5.3 | 97 | 2.1 | 14.7 | 9.7 | 99 | 6.8 | 0.7 |
| /ɝ/ heard | 100 | 2.1 | 8.3 | 100 | 1.8 | 12.4 | 2.2 | 100 | 6.6 | 0 |

All tokens at once, for each reader and rate (§8, §9):

<!-- fv-table: errors-overall -->

| Reader | Tokens | F1 read % | F1 p90 % | F1 gross % | F2 read % | F2 p90 % | F2 gross % | /i/ F2 read % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| App reader, 48 kHz | 1668 | 96 | 6.3 | 0.2 | 96 | 6.7 | 5.5 | 79 |
| Candidate, 48 kHz | 1668 | 99 | 6.3 | 0.2 | 99 | 5.3 | 1 | 96 |
| App reader, 44.1 kHz | 1668 | 96 | 6.1 | 0.4 | 96 | 7.3 | 6.7 | 78 |
| Candidate, 44.1 kHz | 1668 | 98 | 6.2 | 0.7 | 99 | 5.9 | 2.8 | 94 |

How to read it. F1 is read well everywhere (gross under 1 % in every group).
F2 is read well on the front vowels (/i/ to /æ/: no gross error at all), and
the gross errors sit on the open back vowels: /ɑ/ 14.2 %, /ɔ/ 24.8 %, /ʌ/
9.7 %. The cause is how close F2 sits to F1. Binned by the hand F2/F1 of
/ɑ/, /ɔ/ and /ʌ/ read at or below 300 Hz:

<!-- fv-table: spacing -->

| F2/F1 (hand) | Open-vowel tokens | F2 read | F2 gross % (95 % CI) | Candidate F2 gross % (95 % CI) |
| --- | --- | --- | --- | --- |
| < 1.65 | 172 | 156 | 31 (24–38) | 6 (3–11) |
| 1.65–1.82 | 99 | 98 | 9 (5–17) | 3 (1–9) |
| 1.82–2.0 | 66 | 64 | 5 (2–13) | 0 (0–6) |
| ≥ 2.0 | 69 | 68 | 4 (2–12) | 0 (0–5) |

Close formants merge into one envelope peak, the F2 bump stays under the
1.5 dB of prominence the reader asks, and the next peak, F3, is taken as
F2. Within /ɑ/ alone the gross share falls the same way with the spacing
(17 of 87 under 1.82, 1 of 39 at 1.82 or more). Spanish /a/'s F2/F1 for
men is 1389/658 and 1356/612 Hz (2.1 and 2.2: Chládková, Escudero &
Boersma 2011, Table I), in the last row; American /ɑ/ is mostly in the
first two.

/i/ is not read when its F2 is over 3000 Hz, where the reader stops
looking; the reader then abstains, which is the safe failure:

<!-- fv-table: i-unread -->

| Group | /i/ tokens | F2 not read | Hand F2 > 3000 Hz | Not read, hand F2 > 3000 Hz | Candidate: F2 not read |
| --- | --- | --- | --- | --- | --- |
| Men | 45 | 0 | 0 | 0 | 0 |
| Women | 48 | 0 | 2 | 0 | 0 |
| Children | 46 | 29 | 31 | 29 | 6 |

The > 300 Hz rows are 10 tokens and say nothing either way.

## 5. I to A (s34): what an F2 fall can tell

**The two sides of the cut.** For each speaker, e = (measured − hand) ln
ratio of F2 between their /i/ and another vowel. The cut has two jobs, each
judged on its own pairs. Against an E (/eɪ/, /ɛ/, /æ/ pairs) it must let
through at most 10 % of a Spanish E as open as ln 0.285 (the low tail
`vowel-bridge.js` cites from Chládková, Escudero & Boersma 2011): the cut
must be at least 0.285 + q90(e), the lower edge. For an A (/ɑ/, /ʌ/ pairs)
it must pass at least 90 % of a Spanish I → A (ln 0.46): the cut must be at
most 0.46 + q10(e), the upper edge. The first version of this note pooled
both kinds of pair; the E pairs carry no gross error and the A pairs do, so
pooling put the A side's misses under the pooled 10th percentile and showed
an upper edge of 0.40–0.42 where the A side alone has none at 150–250 Hz.
The last column is the share of the 2000 speaker resamples whose edge puts
0.32 on the wrong side:

<!-- fv-table: detect -->

| F0 band (Hz) | Side | Reader | Pairs read | Speakers | q10 (ln) | q90 (ln) | Gross % | Edge (ln) | Edge 95 % CI (speakers resampled) | Resamples with 0.32 past the edge % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ≤ 150 | E (/eɪ/ /ɛ/ /æ/): cut from | App | 85 | 29 | -0.027 | 0.021 | 0 | 0.306 | 0.303 to 0.35 | 7 |
| ≤ 150 | E (/eɪ/ /ɛ/ /æ/): cut from | Candidate | 85 | 29 | -0.029 | 0.02 | 0 | 0.305 | 0.3 to 0.311 | 0 |
| ≤ 150 | A (/ɑ/ /ʌ/): cut up to | App | 58 | 29 | -0.07 | 0.015 | 6.9 | 0.39 | -0.377 to 0.424 | 24 |
| ≤ 150 | A (/ɑ/ /ʌ/): cut up to | Candidate | 58 | 29 | -0.07 | 0.002 | 0 | 0.39 | 0.371 to 0.412 | 0 |
| ≤ 150 | A with F2/F1 ≥ 2.0: cut up to | App | 10 | 10 | -0.034 | 0.029 | 0 | 0.426 | 0.424 to 0.441 | 0 |
| ≤ 150 | A with F2/F1 ≥ 2.0: cut up to | Candidate | 10 | 10 | -0.045 | 0.023 | 0 | 0.415 | 0.415 to 0.437 | 0 |
| 150–250 | E (/eɪ/ /ɛ/ /æ/): cut from | App | 199 | 68 | -0.028 | 0.018 | 0 | 0.303 | 0.299 to 0.309 | 0 |
| 150–250 | E (/eɪ/ /ɛ/ /æ/): cut from | Candidate | 251 | 86 | -0.027 | 0.019 | 0 | 0.304 | 0.3 to 0.307 | 0 |
| 150–250 | A (/ɑ/ /ʌ/): cut up to | App | 126 | 66 | -0.656 | 0.015 | 18.3 | -0.196 | -0.278 to -0.004 | 99 |
| 150–250 | A (/ɑ/ /ʌ/): cut up to | Candidate | 163 | 84 | -0.068 | 0.023 | 3.1 | 0.392 | 0.351 to 0.402 | 0 |
| 150–250 | A with F2/F1 ≥ 2.0: cut up to | App | 27 | 24 | -0.03 | 0.021 | 3.7 | 0.43 | -0.02 to 0.442 | 7 |
| 150–250 | A with F2/F1 ≥ 2.0: cut up to | Candidate | 40 | 36 | -0.035 | 0.04 | 0 | 0.425 | 0.408 to 0.431 | 0 |
| 250–300 | E (/eɪ/ /ɛ/ /æ/): cut from | App | 46 | 16 | -0.035 | 0.016 | 0 | 0.301 | 0.288 to 0.401 | 30 |
| 250–300 | E (/eɪ/ /ɛ/ /æ/): cut from | Candidate | 62 | 22 | -0.042 | 0.012 | 0 | 0.297 | 0.29 to 0.309 | 0 |
| 250–300 | A (/ɑ/ /ʌ/): cut up to | App | 28 | 15 | -0.062 | 0.036 | 7.1 | 0.398 | -0.191 to 0.416 | 28 |
| 250–300 | A (/ɑ/ /ʌ/): cut up to | Candidate | 38 | 20 | -0.071 | 0.006 | 0 | 0.389 | 0.37 to 0.408 | 0 |
| 250–300 | A with F2/F1 ≥ 2.0: cut up to | App | 8 | 6 | -0.062 | -0.006 | 0 | 0.398 | 0.393 to 0.427 | 0 |
| 250–300 | A with F2/F1 ≥ 2.0: cut up to | Candidate | 13 | 10 | -0.071 | 0.005 | 0 | 0.389 | 0.387 to 0.422 | 0 |

**What a cut buys on each side.** The share of the Spanish falls that reach
each cut when read with these pairs' errors (low-tail E: should be at most
10 %; A: should be at least 90 %):

<!-- fv-table: sweep -->

| F0 band (Hz) | Cut (ln) | Spanish low E (ln 0.285) passing % (95 % CI) | Spanish A (ln 0.46) passing % (95 % CI) | Spanish A, F2/F1 ≥ 2.0, passing % (95 % CI) |
| --- | --- | --- | --- | --- |
| ≤ 150 | 0.26 | 87 (78–94) | 93 (84–100) | 100 (100–100) |
| ≤ 150 | 0.28 | 60 (46–73) | 93 (84–100) | 100 (100–100) |
| ≤ 150 | 0.3 | 27 (14–40) | 93 (84–100) | 100 (100–100) |
| ≤ 150 | 0.32 | 5 (0–13) | 93 (84–100) | 100 (100–100) |
| ≤ 150 | 0.34 | 4 (0–11) | 93 (84–100) | 100 (100–100) |
| ≤ 150 | 0.36 | 4 (0–11) | 93 (84–100) | 100 (100–100) |
| ≤ 150 | 0.38 | 1 (0–4) | 93 (84–100) | 100 (100–100) |
| 150–250 | 0.26 | 87 (82–92) | 82 (74–89) | 96 (88–100) |
| 150–250 | 0.28 | 54 (48–61) | 82 (74–89) | 96 (88–100) |
| 150–250 | 0.3 | 13 (9–18) | 82 (74–89) | 96 (88–100) |
| 150–250 | 0.32 | 3 (1–5) | 81 (73–89) | 96 (88–100) |
| 150–250 | 0.34 | 1 (0–2) | 80 (72–88) | 96 (88–100) |
| 150–250 | 0.36 | 1 (0–2) | 79 (71–87) | 96 (88–100) |
| 150–250 | 0.38 | 0 (0–0) | 79 (70–86) | 96 (88–100) |
| 250–300 | 0.26 | 80 (67–93) | 93 (83–100) | 100 (100–100) |
| 250–300 | 0.28 | 43 (29–59) | 93 (83–100) | 100 (100–100) |
| 250–300 | 0.3 | 13 (0–29) | 93 (83–100) | 100 (100–100) |
| 250–300 | 0.32 | 9 (0–23) | 93 (83–100) | 100 (100–100) |
| 250–300 | 0.34 | 7 (0–20) | 93 (83–100) | 100 (100–100) |
| 250–300 | 0.36 | 7 (0–20) | 93 (83–100) | 100 (100–100) |
| 250–300 | 0.38 | 7 (0–20) | 93 (83–100) | 100 (100–100) |

**Re-derived cut: keep ln 0.32.**

- The E side binds. Its edge is 0.301–0.306 in every band; 0.32 is 0.014–
  0.019 above it. At ≤ 150 Hz and 150–250 Hz that margin holds in 93 % and
  100 % of resamples; at 250–300 Hz (16 speakers) in only 70 %: there the
  cut is not determined by this corpus.
- The A side cannot move it. Below the cut, nothing changes for the A
  (81 % → 82 % at 150–250 Hz from 0.32 down to 0.26) while the E floods in
  (3 % → 87 %). The A's misses are F3 read as F2: they read as a fall of
  ln −0.2 to −0.7, under any cut. At 150–250 Hz no cut passes 90 % of the
  A as read; at ≤ 150 and 250–300 Hz the point edge (0.39–0.40) clears 0.32
  but a quarter of the resamples do not.
- How much of this applies to Spanish /a/ is the spacing: an A with F2 at
  least 2.0 times F1 has an edge of 0.40–0.43 in every band, and passes
  0.32 in 96–100 % of pairs; on 8–27 pairs, so this is an indication. A
  learner who darkens and backs the A (a covered, "tall" A, as singers are
  often taught) lowers F2 toward F1 and moves into the rows where the reader
  fails.

**What the lesson would say to these speakers** (each pair as one breath,
the /i/ then the vowel; "unread" means one end had no F2 and the lesson falls
back to the brightness balance, or to "not readable" under automatic gain):

<!-- fv-table: i-to-a -->

| F0 band (Hz) | Vowel after /i/ | Pairs | Men/women/children | Opened % (95 % CI) | Not opened % (95 % CI) | Unread % (95 % CI) | Unread: the /i/ gave no F2 | Hand fall ≥ cut % | Hand fall, median (ln) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ≤ 150 | /ɑ/ hod | 29 | 29/0/0 | 90 (74–96) | 10 (4–26) | 0 (0–12) | 0 | 100 | 0.55 |
| ≤ 150 | /ʌ/ hud | 29 | 29/0/0 | 97 (83–99) | 3 (1–17) | 0 (0–12) | 0 | 100 | 0.69 |
| ≤ 150 | /eɪ/ hayed | 27 | 27/0/0 | 0 (0–12) | 100 (88–100) | 0 (0–12) | 0 | 0 | 0.1 |
| ≤ 150 | /ɛ/ head | 29 | 29/0/0 | 10 (4–26) | 90 (74–96) | 0 (0–12) | 0 | 14 | 0.25 |
| ≤ 150 | /æ/ had | 29 | 29/0/0 | 3 (1–17) | 97 (83–99) | 0 (0–12) | 0 | 0 | 0.18 |
| 150–250 | /ɑ/ hod | 81 | 16/39/26 | 59 (48–69) | 17 (11–27) | 23 (16–34) | 16 | 100 | 0.61 |
| 150–250 | /ʌ/ hud | 84 | 16/40/28 | 65 (55–75) | 11 (6–19) | 24 (16–34) | 18 | 100 | 0.67 |
| 150–250 | /eɪ/ hayed | 84 | 18/39/27 | 0 (0–4) | 80 (70–87) | 20 (13–30) | 17 | 0 | 0.11 |
| 150–250 | /ɛ/ head | 84 | 16/40/28 | 19 (12–29) | 60 (49–69) | 21 (14–31) | 18 | 36 | 0.29 |
| 150–250 | /æ/ had | 84 | 16/40/28 | 1 (0–6) | 77 (67–85) | 21 (14–31) | 18 | 4 | 0.18 |
| 250–300 | /ɑ/ hod | 25 | 0/8/17 | 52 (33–70) | 4 (1–20) | 44 (27–63) | 10 | 100 | 0.58 |
| 250–300 | /ʌ/ hud | 23 | 0/7/16 | 57 (37–74) | 4 (1–21) | 39 (22–59) | 9 | 100 | 0.67 |
| 250–300 | /eɪ/ hayed | 27 | 0/9/18 | 0 (0–12) | 59 (41–75) | 41 (25–59) | 11 | 0 | 0.13 |
| 250–300 | /ɛ/ head | 25 | 0/8/17 | 16 (6–35) | 44 (27–63) | 40 (23–59) | 10 | 36 | 0.29 |
| 250–300 | /æ/ had | 25 | 0/8/17 | 0 (0–13) | 60 (41–77) | 40 (23–59) | 10 | 0 | 0.19 |
| > 300 | /ɑ/ hod | 1 | 0/0/1 | 0 (0–79) | 0 (0–79) | 100 (21–100) | 1 | 100 | 0.69 |
| > 300 | /ʌ/ hud | 2 | 0/1/1 | 50 (9–91) | 0 (0–66) | 50 (9–91) | 1 | 100 | 0.63 |
| > 300 | /eɪ/ hayed | 1 | 0/0/1 | 0 (0–79) | 0 (0–79) | 100 (21–100) | 1 | 0 | 0.14 |
| > 300 | /ɛ/ head | 1 | 0/0/1 | 0 (0–79) | 0 (0–79) | 100 (21–100) | 1 | 100 | 0.4 |
| > 300 | /æ/ had | 1 | 0/0/1 | 0 (0–79) | 0 (0–79) | 100 (21–100) | 1 | 100 | 0.33 |

- The /eɪ/ never passes and /æ/ almost never: an I → E is not credited.
  American /ɛ/ passes 10–19 % as read, fewer than its hand values (14–36 %:
  American /ɛ/ is more open than Spanish /e/, a vowel fact, not an error).
- A real opening to /ɑ/ is called **not opened** in 10 % (4–26) of pairs at
  ≤ 150 Hz and 17 % (11–27) at 150–250 Hz (3 % and 11 % for /ʌ/: the
  F3-for-F2 errors of §4), and is **unread** in 23 % (16–34) and 44 %
  (27–63) of pairs at 150–250 and 250–300 Hz: 26 of those 30 pairs because
  the /i/ had no F2 under 3 kHz.
- What it means: the cut is right where it can be judged; the misses are the
  reader's. A learner with a back, dark A can be told "no opening to A" when
  they opened; a learner with a bright /i/ (most children, a few women) gets
  the balance, which does not reliably tell E from A, or nothing under
  automatic gain.

**What the card says today when the balance judged the breath.** A breath
is read from the balance above 300 Hz, and at or below it whenever the /i/
gave no F2 (the "unread" column above: 23–44 % of /ɑ/ pairs from 150 Hz up).
For a woman, I to A's third note (E4, 330 Hz) is always above the gate. With
a trusted level, a clean balance breath shows "✓ limpia · +3¢ · +2 dB" /
"✓ clean · +3¢ · +2 dB" and no note at all (`adviceFor` says nothing for a
clean breath, and the level line shows only when the level is not
compared); "sin apertura a A" / "no opening to A" shows the same advice as
an F2 read. Only under automatic gain does the card say the opening "can
only be measured from the voice's brightness". So such a breath is credited
with no word that the F2 rule did not cover it. The change proposed for
`js/modes/vowel-bridge.js` (not made here: that file is being edited
elsewhere; tried in a scratch copy, where the lesson's 20 node tests and
the new one pass and a mutant that drops `r.judgeable` is caught):

- a pure `byBrightness(r)`, exported with the lesson's logic: `!!r &&
  r.measure === "bal" && r.judgeable === true` (a breath under automatic
  gain keeps its own note);
- in the note under the rows, after the advice, when `byBrightness(r)`:
  "Aprox.: esta vez la vocal se midió por el brillo de la voz, no por los
  formantes (pasa en notas por encima de unos 300 Hz, o si la I no los dio).
  El brillo no distingue bien una E de una A: abre de verdad hasta la A." /
  "Approx.: this time the vowel was measured from the voice's brightness,
  not its formants (this happens on notes above about 300 Hz, or when the I
  gave none). Brightness does not reliably tell an E from an A: open all
  the way to A.";
- in the review rows, " (por brillo)" / " (by brightness)" after that
  breath's result.

"Does not reliably tell" rather than "cannot tell": the balance was not
measured on this corpus (§11), and docs/65's "cannot" is a design statement,
not a measurement.

## 6. Twang (s35): what the vowel check can tell

Each speaker's /eɪ/ is the neutral and each other vowel a take; "caught" is
`vowelMoved` true (another vowel, not compared), "unchecked" is nothing to
compare (the lesson then compares brightness as if it were the /e/), "hand
values" is the same rule on the hand-measured formants:

<!-- fv-table: twang -->

| F0 band (Hz) | Take after /eɪ/ | Pairs | Men/women/children | Caught % (95 % CI) | Unchecked % | Caught, hand values % | Hand F1 change, median (ln) | Caught, F1 cut ln 0.2 % (95 % CI) | Caught, F1 and F2 cut ln 0.2 % | Candidate caught % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ≤ 150 | /i/ heed | 27 | 27/0/0 | 30 (16–48) | 0 | 48 | -0.29 | 78 (59–89) | 78 | 22 |
| ≤ 150 | /ɪ/ hid | 34 | 34/0/0 | 0 (0–10) | 0 | 6 | -0.12 | 3 (1–15) | 3 | 0 |
| ≤ 150 | /ɛ/ head | 36 | 36/0/0 | 6 (2–18) | 0 | 0 | 0.19 | 6 (2–18) | 14 | 3 |
| ≤ 150 | /ɑ/ hod | 36 | 36/0/0 | 94 (82–98) | 0 | 97 | 0.45 | 94 (82–98) | 94 | 100 |
| ≤ 150 | /o/ hoed | 36 | 36/0/0 | 89 (75–96) | 0 | 100 | 0.04 | 89 (75–96) | 89 | 100 |
| ≤ 150 | /u/ who'd | 27 | 27/0/0 | 100 (88–100) | 0 | 100 | -0.22 | 100 (88–100) | 100 | 100 |
| 150–250 | /i/ heed | 84 | 18/39/27 | 32 (23–43) | 20 | 51 | -0.27 | 50 (40–60) | 50 | 39 |
| 150–250 | /ɪ/ hid | 79 | 11/41/27 | 3 (1–9) | 1 | 10 | -0.08 | 16 (10–26) | 16 | 4 |
| 150–250 | /ɛ/ head | 87 | 9/45/33 | 1 (0–6) | 1 | 3 | 0.28 | 1 (0–6) | 32 | 1 |
| 150–250 | /ɑ/ hod | 86 | 9/45/32 | 70 (59–78) | 12 | 95 | 0.54 | 70 (59–78) | 71 | 86 |
| 150–250 | /o/ hoed | 82 | 9/43/30 | 89 (80–94) | 6 | 99 | 0.03 | 89 (80–94) | 89 | 99 |
| 150–250 | /u/ who'd | 75 | 18/33/24 | 88 (79–94) | 3 | 99 | -0.22 | 88 (79–94) | 88 | 96 |
| 250–300 | /i/ heed | 27 | 0/9/18 | 15 (6–32) | 41 | 48 | -0.13 | 15 (6–32) | 15 | 26 |
| 250–300 | /ɪ/ hid | 25 | 0/7/18 | 0 (0–13) | 0 | 4 | -0.05 | 8 (2–25) | 8 | 0 |
| 250–300 | /ɛ/ head | 15 | 0/3/12 | 0 (0–20) | 0 | 0 | 0.29 | 0 (0–20) | 27 | 0 |
| 250–300 | /ɑ/ hod | 16 | 0/3/13 | 69 (44–86) | 13 | 88 | 0.55 | 69 (44–86) | 81 | 81 |
| 250–300 | /o/ hoed | 20 | 0/5/15 | 85 (64–95) | 5 | 95 | 0.05 | 85 (64–95) | 85 | 90 |
| 250–300 | /u/ who'd | 35 | 0/15/20 | 77 (61–88) | 9 | 94 | -0.05 | 77 (61–88) | 77 | 86 |
| > 300 | /i/ heed | 1 | 0/0/1 | 0 (0–79) | 100 | 0 | -0.25 | 0 (0–79) | 0 | 0 |
| > 300 | /ɪ/ hid | 1 | 0/0/1 | 0 (0–79) | 100 | 0 | -0.06 | 0 (0–79) | 0 | 0 |
| > 300 | /ɛ/ head | 1 | 0/0/1 | 0 (0–79) | 100 | 0 | 0.32 | 0 (0–79) | 0 | 0 |
| > 300 | /ɑ/ hod | 1 | 0/0/1 | 0 (0–79) | 100 | 0 | 0.34 | 0 (0–79) | 0 | 0 |
| > 300 | /o/ hoed | 1 | 0/0/1 | 0 (0–79) | 100 | 0 | 0.02 | 0 (0–79) | 0 | 0 |
| > 300 | /u/ who'd | 2 | 0/0/2 | 0 (0–66) | 100 | 0 | 0.01 | 0 (0–66) | 0 | 0 |

And the error of twang's own comparison on each formant (kept readings,
medians), over each speaker's /eɪ/ against their other eleven vowels:

<!-- fv-table: twang-error -->

| F0 band (Hz) | Formant | Pairs read | q10 (ln) | q90 (ln) | Error under −0.3 % | Error under −0.2 % | Read drop past ln 0.3, hand's not | Hand drop past ln 0.3, read's not |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ≤ 150 | F1 | 371 | -0.03 | 0.072 | 0 | 0 | 0 | 11 |
| ≤ 150 | F2 | 371 | -0.039 | 0.05 | 0 | 0 | 4 | 16 |
| 150–250 | F1 | 859 | -0.05 | 0.081 | 0 | 0.2 | 4 | 25 |
| 150–250 | F2 | 861 | -0.028 | 0.08 | 0 | 0 | 3 | 64 |
| 250–300 | F1 | 204 | -0.049 | 0.058 | 0 | 0 | 0 | 2 |
| 250–300 | F2 | 207 | -0.022 | 0.091 | 0 | 0 | 0 | 16 |
| > 300 | F1 | 0 | — | — | — | — | 0 | 0 |
| > 300 | F2 | 0 | — | — | — | — | 0 | 0 |

- **The measure is not what limits the check.** No pair's error reached
  −0.3 on F1 or on F2 in any band; at most 0.2 % of pairs reached −0.2. Near
  the threshold, a read drop crossed ln 0.3 where the hand's did not in 4
  F1 and 7 F2 pairs of about 1430 (and the other way round far more often: the
  reader errs toward "same vowel"). A take of the same vowel is not called
  another vowel by measurement error (take-to-take variation of a real
  singer is not in this corpus, §11).
- **The rule is.** Even with the hand values, only 48–51 % of /i/ takes fall
  more than ln 0.3 from /eɪ/ in F1 or F2 (the median /eɪ/ → /i/ F1 change is
  ln −0.29, −0.27 and −0.13 by band). As read, 15–32 % are caught. A spread
  /i/ brightens the 2–4 kHz band, so a missed /i/ is counted as twang.
- **Re-derived F1 cut.** The measure supports an F1 drop of ln 0.2 (about
  18 %): /i/ caught 78 % (59–89) at ≤ 150 Hz and 50 % (40–60) at 150–250 Hz,
  from 30 % and 32 %; /ɛ/ unchanged (6 %, 1 %, 0 %), because its F1 rises;
  /ɪ/ 3–16 %, a closer vowel, which brightens too. At 250–300 Hz it changes
  nothing (15 %): there the /i/ is unread or its F1 is under the 1.8·F0 line.
  F2 stays at ln 0.3: an F2 cut of ln 0.2 as well adds no /i/ and flags
  /ɛ/ in 14 %, 32 % and 27 % of pairs. This is a proposal to weigh with
  Spanish data (§10).
- **Unchecked /i/** (20 % at 150–250 Hz, 41 % at 250–300): the /i/'s F2 is
  above 3 kHz, `formants()` returns nothing, so there is no F1 either and
  nothing to compare.
- **The F1 line from C4 up** (`F1_UNDER`): the 27 /eɪ/→/i/ pairs at
  250–300 Hz are 9 women's and 18 children's speech, caught 15 % (6–32)
  (hand values 48 %). This corpus cannot validate the rule as sung at C4;
  the synthetic voices of §7 are the only other evidence.
- /ɑ/, /o/ and /u/ takes are caught 69–100 % (the F2 drop), less where the
  reader read F3 as F2.

## 7. The 300 Hz gate on synthetic voices (labelled synthetic)

The corpus cannot test the gate itself: 10 tokens are above 300 Hz. So each
token's hand F0 and F1–F3 drive a source-filter synthesis, read through the
same frames and the same reader (`--synth`):

- **Source**: a Rosenberg (1971) glottal flow pulse (40 % of the period
  opening, 16 % closing, then closed), radiated (first difference), with
  0.5 % cycle-to-cycle jitter, 0.2 dB shimmer and white aspiration noise
  25 dB under the source; 0.4 s at 48 kHz, seeded.
- **Filter**: five Klatt (1980) two-pole resonators in cascade: the
  speaker's F1–F3, and F4 and F5 at 1.4 and 1.8 times F3 (a uniform tube's
  spacing, not measured); bandwidths from Hawks & Miller (1995), *JASA* 97,
  1343–1344, including their F0 scaling 1 + 0.25·(F0 − 132)/88, held at
  5 kHz past which the polynomial was not fitted. The coefficients were
  checked against OpenSauce's implementation (Yu 2017, Apache-2.0); no code
  was taken from it.
- **Pitch**: each token's own F0 (a check against the recordings), then C4
  (262), D4 (294), E4 (330), F♯4 (370) and A4 (440 Hz), with the formants
  unchanged: singers often tune F1 toward a harmonic at high pitch, which
  this does not model.

<!-- fv-table: synth-errors -->

| F0 (Hz), synthetic | Tokens | F1 read % | F1 median % | F1 p90 % | F1 gross % | F2 read % | F2 median % | F2 p90 % | F2 gross % | /ɑ/ F2 gross % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Own F0 (check) | 1617 | 97 | 2.8 | 6.6 | 0 | 97 | 1 | 3.1 | 0.6 | 0.8 |
| 262 | 1617 | 98 | 6.2 | 16.9 | 2.2 | 98 | 2 | 5.7 | 1.9 | 3.1 |
| 294 | 1617 | 96 | 8.6 | 20.7 | 7.3 | 96 | 2.4 | 7 | 4.1 | 11.2 |
| 330 | 1617 | 97 | 10.5 | 23.4 | 13.7 | 97 | 2.9 | 9.6 | 6.6 | 8.7 |
| 370 | 1617 | 95 | 10.2 | 23.4 | 13.2 | 95 | 3.4 | 11.2 | 6.9 | 5.2 |
| 440 | 1617 | 94 | 8.7 | 27.8 | 21.1 | 94 | 4.9 | 19.5 | 10.2 | 11.2 |

<!-- fv-table: synth-lessons -->

| F0 (Hz), synthetic | Formants of | E edge (ln) | E edge 95 % CI | Resamples with 0.32 under the E edge % | A edge (ln) | /ɑ/ opened % (95 % CI) | /ɛ/ opened % (95 % CI) | Twang /i/ caught % (95 % CI) | Twang /i/ unchecked % | Twang /i/ caught, true formants % | Twang /ɛ/ caught % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Own F0 (check) | Men | 0.296 | 0.293 to 0.298 | 0 | 0.444 | 100 (92–100) | 7 (2–19) | 55 (40–69) | 0 | 62 | 5 |
| Own F0 (check) | Women | 0.3 | 0.294 to 0.303 | 0 | 0.431 | 86 (73–94) | 42 (29–57) | 37 (24–52) | 0 | 44 | 5 |
| Own F0 (check) | Children | 0.289 | 0.286 to 0.298 | 0 | 0.433 | 32 (19–47) | 5 (1–17) | 3 (0–14) | 65 | 51 | 2 |
| 262 | Men | 0.333 | 0.321 to 0.343 | 98 | 0.441 | 100 (92–100) | 19 (10–33) | 90 (78–96) | 0 | 64 | 0 |
| 262 | Women | 0.307 | 0.299 to 0.314 | 0 | 0.422 | 86 (73–94) | 40 (27–55) | 15 (7–28) | 0 | 73 | 5 |
| 262 | Children | 0.297 | 0.29 to 0.305 | 0 | 0.43 | 37 (23–53) | 10 (4–24) | 3 (0–14) | 62 | 57 | 0 |
| 294 | Men | 0.347 | 0.338 to 0.354 | 100 | 0.419 | 91 (78–96) | 19 (10–33) | 76 (61–87) | 0 | 7 | 7 |
| 294 | Women | 0.316 | 0.308 to 0.382 | 12 | -0.047 | 66 (51–78) | 40 (27–55) | 49 (34–64) | 2 | 49 | 7 |
| 294 | Children | 0.304 | 0.296 to 0.317 | 0 | 0.426 | 29 (17–45) | 13 (6–27) | 14 (6–28) | 57 | 78 | 0 |
| 330 | Men | 0.341 | 0.328 to 0.42 | 100 | 0.386 | 100 (92–100) | 26 (15–40) | — | — | — | — |
| 330 | Women | 0.341 | 0.321 to 0.402 | 99 | 0.406 | 82 (68–90) | 44 (31–59) | — | — | — | — |
| 330 | Children | 0.316 | 0.298 to 0.342 | 25 | 0.391 | 39 (26–55) | 13 (6–27) | — | — | — | — |
| 370 | Men | 0.335 | 0.327 to 0.349 | 100 | 0.384 | 100 (92–100) | 21 (11–35) | — | — | — | — |
| 370 | Women | 0.352 | 0.324 to 0.375 | 100 | 0.383 | 77 (63–87) | 44 (31–59) | — | — | — | — |
| 370 | Children | 0.331 | 0.3 to 0.344 | 75 | 0.416 | 34 (21–50) | 5 (1–17) | — | — | — | — |
| 440 | Men | 0.381 | 0.353 to 0.392 | 100 | -0.401 | 84 (70–92) | 19 (10–33) | — | — | — | — |
| 440 | Women | 0.339 | 0.322 to 0.359 | 98 | -0.134 | 70 (56–82) | 40 (27–55) | — | — | — | — |
| 440 | Children | 0.297 | 0.261 to 0.31 | 0 | -0.064 | 18 (9–33) | 3 (0–13) | — | — | — | — |

- **The check against the recordings.** At the speakers' own pitch the
  synthetic E side's edge is 0.289–0.300 by group, against 0.301–0.306 from
  the recordings: the synthetic voices reproduce the side that binds the
  cut. They do not reproduce the A side's gross errors (synthetic edge
  0.43–0.44, F2 gross 0.6 % of all tokens against 5.5 %): an all-pole voice
  gives LPC two clean peaks where a recorded /ɑ/ often gives one. On the A
  side they are a best case. They do reproduce the /i/ the reader cannot
  read (F2 over 3000 Hz): children's /ɑ/ is opened in only 18–39 % of
  pairs at every pitch for that reason.
- **The gate.** With women's formants, which is what I to A reads at C4,
  D4 and E4, the E side's edge is 0.307 (0.299–0.314) at C4, 0.316
  (0.308–0.382) at D4, where 12 % of resamples put it past 0.32 and the A
  side starts to fail (/ɑ/ opened 66 %, 51–78), and 0.341 at E4 (99 % past
  0.32), 0.35 at F♯4. The F2 rule stops working between D4 and E4, and the
  gate (300 Hz) sits between them. With men's formants the edge is past
  0.32 from C4 (0.333; 98 %): a man who picks the higher octave would be
  read with an E side wider than the cut. Children's formants hold to D4
  (0.304) and cross at E4 (0.316, 25 %) or F♯4 (0.331).
- **F1 at high pitch.** F1 gross errors climb from 2 % at C4 to 7 % at D4,
  14 % at E4 and 21 % at A4 (all groups): the harmonics are too sparse for
  LPC to trace F1, which is why twang keeps F1 only at 1.8·F0 or more.
- **Twang's F1 line at C4 and D4.** Synthetic /i/ takes after /eɪ/ are
  caught 15 % (7–28) of the time with women's formants at C4 and 49 %
  (34–64) at D4; with men's 90 % and 76 %; with children's 3 % and 14 %.
  With the true formants (the rule on the values the voices were made
  from) the women's C4 takes would be caught 73 % of the time. So twang's
  vowel check for a woman at C4 is weak, and the reader, not the rule, is
  why. The children's takes are mostly unchecked (57–65 %: their /i/'s F2
  is over 3000 Hz, so the reader gives nothing). The men's 90 % as read
  against 64 % with the true formants (76 % against 7 % at D4) is reader
  error that happens to help: the men's /eɪ/ F1 (476 Hz on average; 29 of
  45 at or over C4's line of 472 Hz, 6 over D4's 529 Hz) sits near the
  line, so which side of it a reading lands on decides the verdict. It is
  not a property to rely on.
- **What this does not show.** Real singers' voices at these pitches,
  vibrato, formant tuning toward a harmonic, a sung /i/ that is not an
  American /i/: none is modelled. What fails here fails at least as badly
  on real voices; what passes here is not proven.

## 8. A candidate reader (not shipped)

```diff
       for (let k = 0; k <= order; k++) {
-        re += a[k] * c[k];
-        im -= a[k] * s[k];
+        re += a[k] * Math.pow(1 / 0.97, k) * c[k];
+        im -= a[k] * Math.pow(1 / 0.97, k) * s[k];
       }
…
-    const f2c = peaks.filter((p) => p.hz >= Math.max(550, f1 + 180) && p.hz <= 3000 && p.prom >= 1.5);
+    const f2c = peaks.filter((p) => p.hz >= Math.max(550, f1 + 180) && p.hz <= (f1 < 500 ? 3600 : 3000) && p.prom >= 1.5);
```

The first change evaluates the LPC envelope on a circle of radius 0.97
inside the unit circle, which sharpens every resonance so that two close
formants show as two peaks (McCandless 1974, IEEE Trans. ASSP 22:135–141);
the second lets F2 be found up to 3600 Hz, but only after an F1 under
500 Hz (a close front vowel such as a bright /i/), where nothing else can
sit at 3–3.6 kHz but F2 or F3 of an /i/. Through the lessons, at both rates
(each cell a share of the pairs with its 95 % interval):

<!-- fv-table: i-to-a-readers -->

| F0 band (Hz) | Vowel after /i/ | Pairs | App 48 kHz opened % | Candidate 48 kHz opened % | App 44.1 kHz opened % | Candidate 44.1 kHz opened % |
| --- | --- | --- | --- | --- | --- | --- |
| ≤ 150 | /ɑ/ hod | 29 | 90 (74–96) | 100 (88–100) | 93 (78–98) | 97 (83–99) |
| ≤ 150 | /ʌ/ hud | 29 | 97 (83–99) | 100 (88–100) | 100 (88–100) | 100 (88–100) |
| ≤ 150 | /eɪ/ hayed | 27 | 0 (0–12) | 0 (0–12) | 0 (0–12) | 0 (0–12) |
| ≤ 150 | /ɛ/ head | 29 | 10 (4–26) | 7 (2–22) | 7 (2–22) | 7 (2–22) |
| ≤ 150 | /æ/ had | 29 | 3 (1–17) | 0 (0–12) | 0 (0–12) | 0 (0–12) |
| 150–250 | /ɑ/ hod | 81 | 59 (48–69) | 93 (85–97) | 48 (38–59) | 84 (74–90) |
| 150–250 | /ʌ/ hud | 84 | 65 (55–75) | 99 (94–100) | 58 (48–68) | 93 (85–97) |
| 150–250 | /eɪ/ hayed | 84 | 0 (0–4) | 0 (0–4) | 0 (0–4) | 0 (0–4) |
| 150–250 | /ɛ/ head | 84 | 19 (12–29) | 27 (19–38) | 18 (11–27) | 27 (19–38) |
| 150–250 | /æ/ had | 84 | 1 (0–6) | 5 (2–12) | 2 (1–8) | 2 (1–8) |
| 250–300 | /ɑ/ hod | 25 | 52 (33–70) | 76 (57–89) | 48 (30–67) | 56 (37–73) |
| 250–300 | /ʌ/ hud | 23 | 57 (37–74) | 83 (63–93) | 57 (37–74) | 65 (45–81) |
| 250–300 | /eɪ/ hayed | 27 | 0 (0–12) | 0 (0–12) | 0 (0–12) | 0 (0–12) |
| 250–300 | /ɛ/ head | 25 | 16 (6–35) | 24 (11–43) | 20 (9–39) | 20 (9–39) |
| 250–300 | /æ/ had | 25 | 0 (0–13) | 0 (0–13) | 0 (0–13) | 0 (0–13) |
| > 300 | /ɑ/ hod | 1 | 0 (0–79) | 0 (0–79) | 0 (0–79) | 100 (21–100) |
| > 300 | /ʌ/ hud | 2 | 50 (9–91) | 50 (9–91) | 50 (9–91) | 100 (34–100) |
| > 300 | /eɪ/ hayed | 1 | 0 (0–79) | 0 (0–79) | 0 (0–79) | 0 (0–79) |
| > 300 | /ɛ/ head | 1 | 0 (0–79) | 0 (0–79) | 0 (0–79) | 0 (0–79) |
| > 300 | /æ/ had | 1 | 0 (0–79) | 0 (0–79) | 0 (0–79) | 0 (0–79) |

Measured as one-off checks with the same tool (`--candidate <file>`; the
files differ from the shipped reader only by the lines shown), on all 1668
tokens at 48 kHz, gross F2 errors and /i/ read:

| Reader | Change | Gross F2 % | /i/ F2 read % |
| --- | --- | --- | --- |
| Shipped | — | 5.5 | 79 |
| Radius only | the two `re`/`im` lines above | 1.0 | 81 |
| Ceiling only | `p.hz <= 3600` for every vowel | 7.4 | 100 |
| Both (this note's first version) | radius and `p.hz <= 3600` | 1.7 | 100 |
| Candidate | radius and `p.hz <= (f1 < 500 ? 3600 : 3000)` | 1.0 | 96 |
| Candidate at F1 < 450 Hz | radius and `f1 < 450` | 1.0 | 88 |

The ceiling alone takes F3 for F2 wherever F2 was missed; with the radius
the misses are rarer, but a ceiling for every vowel still turns some of the
shipped reader's abstentions (the safe failure) into F3-as-F2 readings.
Keeping the 3600 Hz ceiling to an F1 under 500 Hz keeps the radius's 1.0 %
and reads 96 % of /i/. These one-off rows are not in the committed summary;
the candidate's are.

Its costs, stated:

- **More American /ɛ/ and /æ/ credited as an opening** (§5's table): /ɛ/
  19 → 27 % at 150–250 Hz and 16 → 24 % at 250–300 Hz; /æ/ 1 → 5 % at
  150–250 Hz. The reader now reads the bright /i/ it used to skip, whose
  fall to /ɛ/ is truly past the cut in 36 % of pairs by hand; the E side's
  edge (0.297–0.305, §5) is unchanged, so a Spanish /e/ is not more at risk,
  but an /e/ as open as American /ɛ/ would be credited more often.
- **4 % of /i/ stay unread** (6 children's), against none with a ceiling for
  every vowel.
- **Twang's /i/ caught at ≤ 150 Hz** drops from 30 to 22 % while it rises at
  150–300 Hz (32 → 39 %, 15 → 26 %).
- It changes the vowel picture of s20 and both lessons at once. With the
  first version's candidate, 92 of the 93 tests in the five node files that
  load the reader passed; the one that failed is twang's "from C4 up,
  through the app's own LPC …", whose last assertion states the old
  reader's limit (the F2 rise did not separate twang from the /i/). That
  run was not repeated for this candidate, and the browser specs that draw
  the reader (`class-vowel-bridge`, `exercise-viz-resonance`,
  `exercise-viz`) were not run with either.

## 9. The device's sample rate

The same run at 44.1 kHz (the reader decimates to 11 025 Hz instead of
12 000 Hz; the frame stays 2048 samples, 46.4 ms):

<!-- fv-table: alt-rate -->

| Group (44.1 kHz) | F1 median % | F1 p90 % | F2 read % | F2 median % | F2 p90 % | F2 gross % |
| --- | --- | --- | --- | --- | --- | --- |
| Men | 1.7 | 5.5 | 100 | 1.4 | 5 | 1.7 |
| Women | 1.7 | 6.7 | 98 | 1.3 | 75.9 | 11.4 |
| Children | 1.8 | 6.1 | 90 | 1.2 | 6.3 | 6.7 |

Men and children read about as at 48 kHz; women's open back vowels take
F3 for F2 more often (F2 gross 11.4 % against 7.9 %), the A side's gross
share at 150–250 Hz is 26.7 % (18.3 % at 48 kHz), and I to A's /ɑ/ at
150–250 Hz is opened in 48 % of pairs (59 % at 48 kHz; §8's table). The E
side's edge is 0.306 / 0.310 / 0.305 by band, as at 48 kHz, so the cut is
right at either rate. Which rate a learner's browser runs is the device's
choice (often 48 kHz on phones, 44.1 kHz on some laptops and headsets), so
this is a device dependence the lessons do not disclose today. The
candidate at 44.1 kHz: F2 gross 2.8 % of all tokens (women 3.5 %), /ɑ/
opened 84 % at 150–250 Hz; at 250–300 Hz 56 % (37–73), less than at
48 kHz (76 %), on 25 pairs.

## 10. Thresholds: keep, change, or check

| Threshold | Where | Verdict | Evidence |
|---|---|---|---|
| I to A: F2 falls ≥ 27 % (ln 0.32) | `vowel-bridge.js` `f2OpenLog` | Keep | The E side's edge is 0.301–0.306 in every band; 0.32 clears it at ≤ 250 Hz in 93–100 % of resamples, not determinable at 250–300 Hz (16 speakers). Lowering it adds no A (§5) |
| I to A: the A side | the reader | Check with Spanish voices | No 90/10 cut at 150–250 Hz as read (F3 for F2 on close F1–F2); an A spaced like Spanish /a/ passes 96–100 % (8–27 pairs) |
| I to A, twang: formants read at F0 ≤ 300 Hz | `f0MaxHz`, `F0_MAX` | Keep; say it on the card (§5) | Real voices: 10 tokens above 300 Hz, no evidence. Synthetic best case: with women's formants the E side's edge is 0.307 at C4, 0.316 at D4, 0.341 at E4 (past 0.32 in 99 % of resamples): the gate sits where the F2 rule stops working (§7) |
| Twang: F1 drop ln 0.3 | `twang-compare.js` `VOWEL_LN` | Change F1 to ln 0.2, keep F2 at ln 0.3, after a check on Spanish /e/ and /i/ | /i/ caught 30 → 78 % (≤ 150 Hz), 32 → 50 % (150–250); /ɛ/ unchanged; F1 error under −0.2 in ≤ 0.2 % of pairs; F2 at ln 0.2 would flag /ɛ/ 14–32 % (§6) |
| Twang: F1 kept at ≥ 1.8·F0; the F1 line (≥ 75 % under after ≤ 25 %) | `F1_HARM`, `F1_UNDER` | Unverified on real voices | 27 pairs at 250–300 Hz (9 women, 18 children, speech), 15 % caught; synthetic: women's formants at C4, /i/ caught 15 % (7–28) as read, 73 % with the true formants; men's 90 % (§7) |
| The reader: F2 prominence 1.5 dB, F2 ≤ 3000 Hz | `resonance.js` `formants` | Change (§8), with s20 and twang's C4 test | Gross F2 5.5 → 1.0 %, /i/ read 79 → 96 %; costs in §8 |

## 11. Limits

- **The reference is LPC too.** The hand values are expert-edited LPC tracks;
  where LPC is pulled toward a harmonic (high F0: Vallabha & Tuller 2002;
  Shadle, Nam & Whalen 2016), the reference and the reader can agree and both
  be off. The small median errors (1–2 %) partly reflect two LPC analyses of
  the same audio; the gross errors are real disagreements.
- **Speech, not singing; American English, not Spanish.** /hVd/ words of
  150–450 ms at speaking pitch. The Spanish values used for the cut are men's
  only; women's and children's are assumed to scale (in this corpus the
  median I → A and I → /ɛ/ falls differ by about 0.05 ln across the three
  groups). The A side depends on how close Spanish /a/'s F1 sits to its F2,
  known here only from men's means.
- **Few high voices, few speakers per band.** 188 tokens at 250–300 Hz
  (16 speakers in I to A's E pairs, 15 in its A pairs), 10 above 300 Hz. The
  intervals say what that costs: the 250–300 Hz rows decide nothing alone.
  The synthetic voices of §7 stand in above 300 Hz, as a best case (they
  read the recordings' own pitch about ten times more cleanly than the
  recordings).
- **Fewer frames than the lessons.** We read at most 9 frames (±67 ms); I to A
  reads 400 ms at each end (about 24 frames) and twang asks 8 readings of a
  take of 0.8 s or more. More frames lower frame noise; they do not remove a
  gross error that every frame shares.
- **The hand F0, not the app's pitch detector**, decides the band and the
  1.8·F0 line.
- **One token per vowel per speaker:** how much a real singer's /e/ varies
  from take to take (twang's false "another vowel") is not measured.
- **The brightness balance is not measured here**: what I to A falls back
  to above 300 Hz or without an /i/ F2 needs the analyser's spectrum, not
  the formant reader.
- **One studio recording chain** (16 kHz, low-pass near 7 kHz). Phones,
  rooms and automatic gain are not in it; docs/65 §3's device-dependence
  stands.

## 12. Tests and mutants

`tests/node/formant-validation.test.mjs` (under a few seconds, no download):

- the tables against the summary, cell for cell, with a control that finds a
  changed cell, a missing table, a dropped row, a changed summary value and a
  changed interval; the summary file as the tool writes it;
- the summary against the reader the app ships (the hash of the reader's own
  source), with a control: an edit outside the reader keeps the hash, an
  edit inside changes it, a lost marker is named;
- the tool's rules against the lessons' own: the thresholds (`f2OpenLog`,
  `f0MaxHz`, `minReadings`, `F0_MAX`, `F1_HARM`, `F1_UNDER`, `VOWEL_LN`)
  and the summary's recorded rules; I to A's opening against
  `vowel-bridge.js` `repFacts` on breaths around the cut and its gate
  against `readGate`; twang's frame and verdict against `formantRead` and
  `vowelMoved` on a grid;
- the tool's steps against oracles written in the test: R's type-7
  quantile, the band edges, the WAV reader, a resampled sine against its
  formula, frame placement, the error and gross counts, the spacing bins,
  pair banding, I to A's cut at its edge, the two sides kept apart (a
  fixture whose A pairs carry 20 % gross errors: the A side's edge goes
  below zero while the pooled one stays above 0.4), the Spanish-like A
  pairs, the speaker bootstrap (each speaker drawn brings all their pairs;
  clustered errors give a wider interval than the same errors spread over
  speakers), Wilson's interval at known values, twang's line and drop, each
  verdict's count, and the error on each formant;
- the synthetic voices: Hawks & Miller's bandwidths and their F0 scaling,
  the glottis's period, jitter, shimmer and noise level, the app's reader
  finding the formants given at 120 Hz, and each pitch step applied;
- the whole pipeline on a synthetic corpus (an /a/ then an /i/, the steady
  state on the /i/) through the app's own `formants()`, with a negative
  control of hand values 30 % off.

Mutants FV1–FV28 (`qa/mutants/formant-validation.mjs`, set `lessons`) each
plant a defect the file must catch: frames at the vowel's start, no
resampling, an off-by-one quantile, exclusive band edges, an exclusive cut,
an inclusive line, a rise counted as another vowel, a pair banded by its
lower F0, one judge's steady state, a median of one reading, a report cell
and a summary value that drift apart, a looser gross line, no skip without
data, a reader changed without a new run, the two sides pooled again, a
bootstrap over pairs, a hash over the whole file, I to A's cut and twang's
drop moved in the lessons themselves, Wilson's interval without its z²/4n²
term, twang's F2 error taken from F1, the F2 alternative not applied, no
jitter, the set pitch ignored, the Spanish-like filter ignored, bandwidths
without their F0 scaling, and the noise at half its distance.

## 13. Trade-offs, stated

1. The corpus is fetched by hand, not in CI: CI cannot re-measure; it holds
   the report to the summary, the summary to the reader's source and to the
   lessons' rules. A reader or rule change needs someone with the corpus
   (10–40 minutes on a shared 4-CPU machine).
2. The reader's hash covers `lpcTables()` and `formants()` only. A change
   to a helper outside the slice (VTViz's `clamp`, the frame the engine
   hands over) is not caught by it; the slice keeps an unrelated edit to the
   s20 scenes from needing the corpus.
3. The tool re-implements the lessons' rules rather than calling them, so
   it can weigh other cuts; the test holds the copies to the lessons' code
   at the lessons' values. A lesson that changes a rule turns CI red until
   the tool, the summary and this report follow.
4. Committing aggregates only keeps the author's recordings and per-token
   values out of the repository; a reviewer must download the corpus to
   check a single token.
5. The reference is expert-edited LPC (§11): agreement with it is necessary,
   not sufficient. A second corpus with non-LPC references (for example
   articulatory or high-resolution analyses of sung vowels) would be the next
   check, and is not done here.
6. The synthetic voices answer what the real ones cannot (above 300 Hz) but
   are a best case: an all-pole voice suits LPC. What they show failing
   fails on real voices too; what they show passing is not proven.
7. The candidate reader (§8) is measured but not shipped: shipping it means
   re-running the synthetic C4 tests and rewording twang's reason for the F1
   line, and re-checking s20's vowel picture.
8. American English vowels stand in for Spanish ones; the thresholds' Spanish
   anchors stay men's values from Chládková, Escudero & Boersma (2011).
