# One subgroup list for every report

**Version 1.0.0** · data: [data/study/report-subgroups.v1.json](../../data/study/report-subgroups.v1.json) ·
checker: `node qa/eval/subgroups.mjs report.json`

Every report that gives a learner-facing number (the pilot, a benchmark, a
field metric) shows it for the same five dimensions, or says in words why a
dimension was not recorded. The list is fixed before the data, so nobody can
pick the flattering cut afterwards.

| Dimension | Levels | Pre-specified merges |
| --- | --- | --- |
| Sex (self-reported) | female, male, other or undisclosed | none: a small cell is suppressed, never folded into another |
| Age band | 18-24, 25-39, 40-54, 55+ | 18-39, 40+ |
| Phone tier | entry, mid, high (RAM and age rule in the JSON) | mid+high |
| Browser family | Chrome Android, Samsung Internet, Safari iOS, Firefox, other | every non-Safari browser together |
| SNR class | under 10, 10-20, 20-30, 30 dB and over | under 20, 20 and over |

## Rules

1. **Count people, not clips.** A cell's size is the number of distinct
   people in it. Two hundred takes from four voices are four.
2. **Minimum cell: 10 people.** Under that, the cell shows neither its
   estimate nor its exact count ("fewer than 10"). If exactly one cell of a
   dimension is hidden, the dimension's total is hidden too, so the cell's
   count cannot be worked out by subtraction.
3. **Every estimate has its 95 % interval,** clustered by person, and every
   gap between the best and worst cell has one too. A gap is reported as a
   finding only when its interval excludes zero *and* it exceeds the
   practical threshold set for that metric in its own report.
4. **Merges only as listed.** A cell under 10 may be shown merged with the
   levels its row lists, nothing else.
5. **Not recorded is said, not skipped.** A source without the field (for
   example Vocadito or PESnQ have no phone or SNR class) writes
   `"notRecorded": "<why>"`.

## Why these five, and the trade-offs

- **Sex** decides the octave a voice sits in, and the detector's octave checks
  and the app's piano range behave differently there. Self-report is the only
  source; voice type would be a better acoustic variable, but no one can
  self-report it reliably.
- **Age band** captures age-related voice change (more jitter and tremor) and
  the older learners who have never tried the first run. Bands, never exact
  ages, keep re-identification low.
- **Phone tier** and **browser family** decide the audio path: processing,
  microphones, permission prompts, CPU budget.
- **SNR class** is where the Dec 7 review expects harm to concentrate:
  abstention and wrong notes fall hardest on crowded homes.

What this costs: with 20 to 30 pilot participants most cells fall under 10,
so most of the pilot's subgroup rows will read "fewer than 10" or be merged.
That is the honest result of a small study. The minimum is a privacy floor as
well as a stability one; a lower floor (5) would show more cells with
intervals too wide to use and make a 55+ iPhone user in a small group
recognisable.

Not on the list, deliberately: region within Peru, first language, income.
They matter for reach, but the pilot cannot size them, and asking them adds
sensitive data. Revisit at the full trial.
