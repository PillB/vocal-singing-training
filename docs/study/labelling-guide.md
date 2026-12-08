# Labelling guide: the first clips, who labels them, and how two labellers are compared

**Version 1.0.0** · 7 December 2026 · teacher-facing instructions:
[teacher-rating-rubric.es.md](teacher-rating-rubric.es.md) · statistics:
`qa/eval/agreement-stats.mjs`

## Which clips come first

1. **Pilot songs.** The unaccompanied "Cumpleaños feliz" from days 0, 28 and
   35 of [the pilot](../69-PILOT-PROTOCOL.md): up to 90 clips. These carry the
   rubric labels (pitch accuracy, rhythm, usable, strain).
2. **Pilot pitch-check notes.** Up to 30 x 4 sessions x 34 notes (10 single pitches and 6 four-note patterns). These are not
   rated by ear one by one: each note keeps the app's cents and, offline,
   pYIN's. A 10 % random sample of notes (stratified by session day) is
   labelled by a teacher as *in tune / flat / sharp / wrong note / not sung*,
   to check the app's note verdicts against an ear (kappa, below).
3. **Later:** room recordings from Part C homes (noise and a sung scale), for
   the noise benchmark (thread 8). Same bystander rules.

Wave 0 produces no clips.

## Who labels

- **Two paid voice teachers** (D1 and D2), at least one Peruvian, each with
  5 or more years of teaching. They label independently and never discuss
  clips while labelling.
- **An adjudicator** (a third teacher, or the fonoaudiólogo for strain
  flags) for clips where D1 and D2 differ by 2 or more points.
- **Not Pablo.** He knows each participant's arm and voice, and he built the
  app; his labels would carry both biases. He prepares the packages and runs
  the statistics.
- Teachers sign a confidentiality agreement (no copies, delete at the end)
  and are paid per hour, not per clip, so speed is not rewarded.

## How a package is built (blinding)

1. Clips are trimmed (silence and talk removed; bystander rule: another
   adult's voice is cut, a child's voice deletes the clip) and loudness
   normalised to the same level for listening only.
2. Each clip gets a random 4-character ID; the key (ID to code, day, arm)
   stays with Pablo.
3. The order is shuffled separately for each teacher, mixing days and arms.
4. **10 % hidden duplicates** (the same clip under a second ID) measure each
   teacher's consistency with themself.
5. **5 anchor clips** with agreed ratings open each session for calibration;
   they are not scored.

## How two labellers are compared

Run after each batch, and before anyone looks at results by arm:

```sh
# two columns, one row per clip, the two teachers' pitch ratings (1-5)
node qa/eval/agreement-stats.mjs ratings-pitch.csv
```

| What | Statistic | Proceed when | If not |
| --- | --- | --- | --- |
| Teacher vs teacher, pitch and rhythm | Quadratic weighted kappa with 95 % CI | κw ≥ 0.60 and its lower bound ≥ 0.40 | Recalibrate with the anchors and rate a **new** batch; never re-rate the same clips until they agree |
| Teacher vs teacher, as a measure | ICC(2,1), absolute agreement, with 95 % CI | Lower bound ≥ 0.50 (Koo & Li 2016: under 0.5 is poor) | As above |
| Each teacher vs themself | Quadratic κw on the hidden duplicates | κw ≥ 0.70 | Shorter sessions; check fatigue |
| App vs teachers' mean | Bland-Altman limits (app score rescaled 1-5) and Spearman ρ with CI | Reported, not gated | It is the finding, not a gate |
| Note verdicts, app vs teacher | Unweighted kappa on the 5 verdict classes | Reported, with the confusion table | — |
| Usable yes/no | Unweighted kappa | κ ≥ 0.60 | Tighten the definitions |

**Which app score is set against the teachers, fixed before any clip exists.**
The pilot songs are sung unaccompanied, so each participant picks their own
key, and [the PESnQ check](pesnq-check.md) showed that the app's absolute
in-zone share then scores singers in tune in another key as wrong (r = -0.01
with expert judges), while the teachers' rubric already says that starting in
another key is not an error. So the comparison here uses the **key-removed in-zone
share**: the participant's key (the circular mean of their deviations,
`keyNormalise` in `qa/eval/pesnq-check.mjs`) is removed, then the app's own
game scores the take against one teacher's reference recording of the song,
aligned as in that check. The absolute share is reported beside it. Rule, as
for PESnQ: the app is "comparable to one teacher" if the 95 % interval of
Spearman ρ (app, teachers' mean pitch rating) reaches ρ between the two
teachers; "below one teacher" if its upper bound does not. This is the
confirmatory test of a finding that was post hoc on PESnQ (r = 0.86 there).

Kappa thresholds are conventions (Landis & Koch 1977 called 0.61 to 0.80
"substantial"), not laws; they are fixed here, before any rating, so they
cannot be moved to fit a result. Kappa also depends on how spread the
ratings are: if nearly every clip is a 3, κ will be low however much the
teachers agree, so the confusion table is always shown with it.

## Disagreements

- Both teachers' ratings are kept as given. Nobody overwrites a rating.
- Where they differ by 2 or more, the adjudicator rates the clip blind to
  both; the analysis uses the mean of the two teachers, and a sensitivity
  analysis uses the median of the three.
- A strain flag from either teacher always goes to the fonoaudiólogo,
  whatever the other said.

## Drift

After half of the clips, each teacher re-rates 20 earlier clips (under new
IDs). If their κw with their own earlier ratings drops under 0.70, stop,
recalibrate with the anchors, and note which clips were rated before and
after.

## Files

- `ratings-<rater>-<batch>.csv`, the rubric's format (`clip_id,rater,afinacion,ritmo,calificable,motivos,esfuerzo,nota`).
- `key-<batch>.csv` (Pablo only): `clip_id,code,day,arm,duplicate_of`.
- Neither goes in the public repository. The agreement tables do, as numbers.
