# The improvement loop: explore, fix, predict, measure, every six hours

Started 2026-12-25 on `main` `31c59541`, from the project thread "Test and improve app every 6 hours". The ask: use the
app like a real person, try to break it, fix what breaks, keep predictions against reality, and hold the listening
(pitch, voice type, noise) to the standard a leading lab would. The app has no camera and no pose detection
(searched 2026-12-25: no video capture, no pose model); its machine listening is the pitch detector
([model card](eval/PITCH-DETECTOR-MODEL-CARD.md)), the voice finder ([66](66-VOICE-TYPE-FINDER.md)) and the noise
handling ([75](75-MIC-HONESTY-IN-NOISE.md)).

## 1. One round

1. **Wait for main.** Read the open pull requests and whether a deploy is running; never merge into one.
2. **Predict.** Add this round's claims, each with a chance, to
   [`docs/eval/predictions.v1.json`](eval/predictions.v1.json) and commit them before anything runs.
3. **Prove the instrument.** `node qa/explore/run.mjs --self-test`: every check must catch its planted defect.
4. **Explore.** `node qa/explore/run.mjs --seeds <new range> --workers 3 --out r.json --shots DIR`. New seeds every
   round; the last round's failing seeds again.
5. **Judge each alarm.** `--replay r.json` shortens it to the fewest steps. Decide whether the app or the explorer is
   wrong, and say which in section 4.
6. **Fix** the root cause and its siblings, with a spec that is red without the fix, and a mutant. One pull request per round.
7. **Measure** the listening only when it changed, or when there is new data: section 3.
8. **Score the predictions**: `node qa/eval/predictions.mjs`.
9. **Focus.** Each round also takes one area by hand that random presses do not reach (section 5), in turn.

A round with nothing to fix ends there: it says so and opens no pull request.

## 2. How the design got here: six versions

| # | Design | What an expert would reject, or what the run showed | Changed to |
| --- | --- | --- | --- |
| 1 | Run the existing suites every six hours | They already run on every pull request and nightly. The same script finds the same things (the pesticide paradox); unplanned paths stay unplanned. | Random visits from a seed |
| 2 | Random visits that fail when something throws | A page can be wrong without throwing. Property-based testing of web pages checks what must always hold (Quickstrom, O'Connor and Wickström, PLDI 2022). | Ten promises checked after every action (`qa/explore/oracles.mjs`) |
| 3 | Trust the ten checks | The first self-test missed three plants of ten. One was a blind check: the page clips what runs past its side, so its scroll width never showed a cut-off button. | `nothingCutOff` measures the controls; every check has a plant and the self-test is part of the round |
| 4 | Count every alarm as a defect | In round 1, three of eight distinct alarms were the explorer's (reading a page on its way to another, a script on an empty tab, pressing a control something else covered). | An alarm must still hold 1.2 s later; replay, shorten, picture; every alarm is judged by hand |
| 5 | Retune the detector each round on the benchmark | Tuning and reporting on the same 40 recordings flatters the result ([78](78-TOP-LAB-REVIEW.md) section 4). Forty more rounds of it would only fit the recordings better. | Held-out singers, never tuned on; a change ships only if it wins there, and spends them |
| 6 | Report what was found | Hindsight agrees with everything. | Chances committed first, scored after (Brier), so confidence itself is measured |

## 3. The listening: what is measured, on whom

- **Tuning data:** Vocadito's calibration singers. **Never tuned on:** the 16 amateur choristers of the Choral
  Singing Dataset v1 (Barcelona, Spanish text, CC BY 4.0), `qa/eval/holdout-benchmark.mjs`. The dataset's later
  version carries hand-corrected pitch but is licensed non-commercial, so it is not used.
- **Accuracy:** centred and live, against the detector as it was before December, singers resampled.
- **Calibration:** whether the detector's own confidence (clarity) means the chance of being right: expected
  calibration error over equal-count bins (Nguyen and O'Connor 2015; Guo et al. 2017), Brier score, and a
  two-parameter recalibration (Platt) fitted on Vocadito and judged on the new singers.

**Result, 2026-12-25** ([report](eval/holdout-csd.json); 60 s of each of 16 singers; 18 % of moments left out because the
two reference trackers disagree; 95 % intervals by singer):

| | December detector (shipped) | Before December | Change |
| --- | --- | --- | --- |
| Live, what the learner sees: right within 50 cents | **94.7 %** (93.8 to 95.5) | 91.9 % | +2.8 points (2.4 to 3.3) |
| Live, median error | 6.2 cents | 9.3 cents | 3.2 cents better |
| Centred (delay forgiven): right within 50 cents | **97.5 %** (97.2 to 97.7) | 98.3 % | **0.8 points worse** (0.6 to 1.0) |
| Centred, median error | 4.1 cents | 3.7 cents | 0.5 cents worse |
| An octave too low | 0.04 % | 0.11 % | better |
| Silence read as a note | 2.3 % | 2.7 % | better |

What it says:

- The December change holds on singers it never saw, where it matters (live), but it is **about half the size expected**
  (5 points predicted, 2.8 seen). Part of the gain on Vocadito was the flattery of tuning and reporting on one set.
- It has a cost nobody had reported: with the delay forgiven, the detector is slightly less exact than before.
  The live view keeps the trade worth it; the next change to the detector should try to win that back.
- **Its confidence is too modest, not too bold.** The least clear tenth of the readings has a clarity of 0.79 and is right
  95 % of the time. The calibration error is 3.0 points (2.1 to 4.0).
- The recalibration fitted on Vocadito brings that to 0.8 points (0.4 to 1.2) on the new singers. It is **not shipped**: the
  app uses clarity to decide and never shows it as a chance of being right, and a recalibration that keeps the order of the
  readings changes no such decision. It is the first thing to use if a chance is ever shown.
- Nothing was trained. The detector is a formula (NSDF) with no learned weights, so "training" here means choosing its
  settings, and this set may not be used for that.

The reference is silver (two trackers agreeing), which keeps the easier moments: levels are flattered, comparisons on
the same moments are fair.

## 4. Rounds

**Predictions so far:** 18 resolved; 54 % said on average, 56 % came true; Brier 0.183 against 0.25 for always saying
50 %. The odds on the app were good (0.062); on the pitch detector they were worse than guessing (0.334), too sure of
the December numbers. Eighteen is far too few to judge calibration; it needs some fifty. `node qa/eval/predictions.mjs`.

| Round | Visits | Alarmed | Of them the app's | Distinct app defects | Explorer's own mistakes |
| --- | --- | --- | --- | --- | --- |
| 1 (main `31c59541`) | 200, 6,023 actions | 95 | 67 | 3 | 3 kinds, all fixed |
| 2 (round 1's fixes in) | 200, 8,000 actions | 1 | 1 | 3 (one from repeating round 1's failing seeds, one by hand) | 0 |
| 3 (rounds 1 and 2 fixed, and the fixes of docs/80) | 200, 8,000 actions | 0 | 0 | 0 by random; 15 by hand the same day, on the live site ([80](80-UX-WALKTHROUGH.md)) | 0 |
| 4 (2026-12-28, on round 3's fixes) | 200, 8,000 actions | 0 | 0 | 0 by random; 1 by hand | 0 |

Round 3 is the plainest measure of what the explorer cannot do: it found nothing in the version whose screens were full of
things a person sees at once. Section 6 said so; docs/80 shows how much.

Fixed in round 1:

1. **The keyboard dropped out of an open dialog** when the pressed button went away ("Start the trial" in the plans
   dialog). A keyboard or screen-reader user was left on the page behind it (WCAG 2.4.3). `js/focus-trap.js` now gives
   focus to the dialog itself; not to its first control, which is Close, or the next Enter would shut it.
2. **A double click on what opens a dialog** did the same: the second press fell between the dialog's controls.
3. **A take left halfway was half let go.** Its recording was released while the engine still pointed at it, and the
   guided scenes' listen-back loaded an address that no longer existed.

Fixed in round 2:

4. **A double click on Stop lost the recording just made.** Start comes up where Stop was, so the second press began a new
   take, which replaces the last one, and the microphone stayed on. Start and Stop now ignore the second press of a
   double click, and any press within half a second of one by finger or of the clock running out. Trade-off: a
   deliberate press inside that half second has to be repeated.
5. **A double click on Start ended the take as it began**, the same defect the other way round, found by trying 4's sibling
   by hand: whoever double-clicks everything could never start.
6. **A press on the page behind the tour** took the keyboard out of its card.

Each has a test that fails without the fix (`tests/explorer-round1.spec.js`) and a mutant (LF110 to LF116).

Fixed in round 4, by hand: a week of practice with the clock moved, 28 December to 5 January, one take across midnight on
New Year's Eve. Days, streak, rest days, week and calendar were right. One number was not what it said:

7. **"Longest note" timed any unbroken sound.** A 19-second stretch of a song, with no steady note heard, read "Longest
   note 19.2 s". The counter keeps sirens, trills and phrases on purpose, and the history already saved has them, so the
   name changed, not the number: "Longest unbroken sound", in the stat, the Pro trend, two achievements and the summary for
   a teacher. Trade-off: the label takes three lines on a phone, and the app still has no figure for one steady note
   across exercises. `tests/node/marketing-copy.test.mjs` holds it, with the old word as its control.

No rounds ran between 25 December 08:38 and 28 December 14:02 UTC: the work was stopped. Ten scheduled rounds were missed, and
this one stands for them; they are not counted as rounds without defects.

## 5. What a leading lab would still ask for

| They would ask | Here today |
| --- | --- |
| Data from the people who use it (Andrew Ng: the development set must look like deployment) | **Missing.** No consented learner recordings; the pilot kit exists ([69](69-PILOT-PROTOCOL.md)) and needs people |
| Real devices: latency, automatic gain, phone microphones | **Missing.** [Protocol](eval/PITCH-DEVICE-PLAN.md) written, never run |
| Labels no tracker made, on held-out singers | **Partly.** The held-out reference is two trackers agreeing, which keeps the easier frames |
| Proof that practice with the app improves singing | **Missing.** Needs a controlled study |
| A learned model compared on the same data | Done on Vocadito (CREPE, pYIN); a small one in the browser is untested |
| Calibrated confidence, held-out numbers, ablations, noise and room sweeps, intervals by singer | Done |
| Regression gates that are themselves tested | Done (mutation sets, positive controls) |

Areas taken by hand in turn, the first two done in rounds 3 and 4: (1) keyboard and screen reader through one whole exercise, (2) a week of practice with the
clock moved, (3) two tabs at once, (4) the voice finder and pitch check with difficult voices, (5) the largest text
size and 200 % zoom, (6) a slow phone and a poor connection.

## 6. Limits of the explorer, all of them

- Chromium only. Safari is where most of the app's audio trouble has been; CI's WebKit jobs and real phones cover it, not this.
- The microphone is a synthetic voice. A visit without an alarm says nothing about how a real voice is judged.
- Requests to other hosts are stopped on purpose (no session may reach the live worker), so sign-in and payment are not explored.
- It stops a visit at its first alarm, so a frequent defect hides rarer ones behind it until it is fixed.
- Timing differs between runs: a replay can fail to repeat an alarm, and that is reported as such, never as "fixed".
- It cannot see ugly, confusing or wrong advice. A person still has to look.
