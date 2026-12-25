# The app as leading labs would review it (2026-12-15)

Asked in the project thread "Re-evaluate app like a top AI lab": review the app from the perspective of the labs
that set the bar in each field it touches, and fix the gaps. Source: `main` at `eb55f1a`, with the fifteen open pull
requests read so that this review does not repeat their work. Every claim below names the file, test or source it
rests on; anything not run is marked **not verified**.

## 1. The lenses, and the question each lab would ask first

| Lab, and its field | The first question it would ask | Where the app stands | Status |
| --- | --- | --- | --- |
| A voice-science lab (vocology, vocal dosimetry) | Does the app know how much voice it is asking for? | It rewards practice (streaks, sets, "5 more minutes") and, before this change, counted nothing of the voice used. | **Fixed here** (§3) |
| An audio-ML / MIR lab (pitch tracking) | Is the detector measured on real singing, against baselines, with intervals, on data it was not tuned on? | Real singing (Vocadito, 40 tracks), mir_eval oracle, pYIN and CREPE baselines, recording-level bootstrap: [model card](eval/PITCH-DETECTOR-MODEL-CARD.md). The December fixes were chosen and measured on the same 40 recordings. | **Labelled here** (§4); held-out run open |
| The same lab, on robustness | How does it behave in the rooms and on the phones learners have? | Synthetic noise and devices only; phone latency unmeasured ([PITCH-DEVICE-PLAN](eval/PITCH-DEVICE-PLAN.md)). | Open PRs #108, #113; device run **not verified** |
| A measurement / calibration lab | Do the numbers a learner sees mean what they say, and does the app abstain when it cannot tell? | Score integrity and mic honesty are the subject of open PRs. | Open PRs #111, #108, #112 |
| A learning-science lab | Does practice with the app make singers better, measured against a control? | Study kit and pilot protocol written ([docs/69](69-PILOT-PROTOCOL.md), `docs/study/`); no outcome yet. | Needs people, **not verified** |
| A privacy lab (on-device first) | Does voice leave the device? | Audio and takes stay in IndexedDB; analytics carry no audio-derived values (every `track(` call read on 2026-12-15). The new counter is local, per profile, never synced. | Holds |
| An accessibility lab | Can a learner who cannot see the stage practise pitch? | Live words exist for screen readers (`js/practice-modes.js`, `aria-live`), axe in CI is in PR #104. Whether a blind singer can follow a pitch target while singing has not been tried with one. | **Not verified**; recommended study (§5) |
| A safety / honesty lab | Are claims calibrated, and are medical lines kept? | Copy gate, hoarseness escalation test (four weeks, AAO-HNS 2018), no efficacy claims on the landing pages (searched 2026-12-15). | Holds |

## 2. What other pull requests cover (merged on 2026-12-15 or still open)

Score numbers (#111), noisy rooms (#108, #113), the unaided pitch check (#112), sync merges (#109), the voice finder
in rough recordings (#110), first load (#106), first run and storage durability (#104), slow-phone timing (#103),
erasure and records of processing (#102), payments (#82), nightly CI (#80), the first-win copy (#114) and first-load
bundles (#115). This review adds nothing to those subjects.

## 3. Gap fixed: the app never noticed how much voice a learner used

**Expert objection.** A voice scientist measures load as the *time dose*: seconds the folds actually vibrate (Titze,
Švec & Popolo 2003, *J Speech Lang Hear Res* 46:919). In singers, large doses went with worse effort ratings the
next 24–72 hours, and two heavy days a day apart kept them up (Carroll et al. 2006, *Otolaryngol Head Neck Surg*
135:595; seven singers, observational), and that paper cites an estimated threshold of about 17 minutes of
*continuous* phonation. Real voice use comes in short bursts and short gaps (Titze, Hunter & Švec 2007, *JASA*
121:469). An app that rewards more practice with no notion of dose is the design such a lab would reject first.

**Routes compared.**

| Route | What an expert would reject | Chosen |
| --- | --- | --- |
| A daily cap that ends practice at N minutes | No study sets a safe daily dose for students; a cap presented as safe is a medical claim the evidence does not support, and it blocks a teacher's own plan. | No |
| Wall-clock session timer | Counts silence, reading and rests as load; a 30-minute session can hold 8 voiced minutes. | No |
| Voiced-time counter per stretch, one rest note at a pause | Threshold is a heuristic, and the mic hears only this app. | **Yes** |

**What shipped.** `js/voice-use.js` adds the time the practice engine hears a voice (a frame that is `sounding`
with a `rawFreq`, at most 100 ms a frame; air, hiss and fans are excluded) per profile and local day. A stretch
ends after five minutes with no voice (the cooldown study's five quiet minutes, Peng et al. 2026, already cited in
the app). When a stretch reaches 15 voiced minutes (under the 17-minute estimate), the learner is told once, at the
next 1.5-second pause or at Stop, in a toast and on the take's card:

> El micrófono ha oído tu voz unos 15 minutos desde tu última pausa larga. Unos minutos en silencio ayudan a que
> se recupere. Si la sientes cansada o tensa, termina por hoy.

It never stops a take and names no limit. State machine: [P15 in the atlas](state-machines/practice-and-modes.md).

**Trade-offs, all of them.**
- *Threshold is a heuristic.* 15 voiced minutes is under a cited estimate, not a validated limit; a trained
  singer may find it early, a tired beginner late. The copy says "unos minutos en silencio ayudan" and makes no
  safety claim.
- *Coverage.* Only the practice engine is counted. Practice without the microphone, the voice finder's own
  microphone, singing elsewhere and talking all day are not in it; a teacher's or call-centre worker's day is
  much larger than what the app sees.
- *Intensity and pitch are ignored.* The time dose only; the cycle and distance doses (which weigh high and loud
  voice more) need calibrated SPL, which a phone microphone with automatic gain does not give.
- *One note a stretch.* A second stretch can earn another, but a learner who rests four minutes and goes on is
  told once.
- *Shared device.* Kept per profile, so two singers on one profile share a count.
- *Stop toast.* At Stop the take's own summary toast replaces the note's toast in the same moment, so the card
  (`#rate-rest`, `role="status"`) keeps the words until the next take goes live.
- *Storage.* One small local key per profile (`vt_voice_use_v1`), removed with the profile, never synced.
- *Cost.* About 3 KB in the core bundle; one function call per engine frame.

**Tests (falsifiable).** `tests/node/voice-use.test.mjs` (15): the note at 15 voiced minutes and not a frame
before, at a pause and never mid-phrase, once per stretch and again after five quiet minutes (four do not reset
it), the same moments counted once, noise and air not counted, a stalled frame capped, reload, malformed stored
bags, a new day, another profile (and a take that ends after a switch is written under the profile that sang it), two tabs of one profile taking turns, the real engine reporting a sung tone and not silence. `tests/voice-use.spec.js`
(3, Chromium): a sung take adds 1–3.5 voiced seconds in 2.5 s and a silent mic adds none; past the threshold the
note is on the card after Stop, whole at 360 and 1280 px, and leaves when the next take goes live. Mutants VOU1–VOU8
(`ops` set) and two browser mutations (listener removed, engine hook removed) each turned a test red.

**Not verified.** Real microphones and real singing (the synthetic 220 Hz tone stands in), Safari/WebKit, and
whether learners find the note useful or annoying (a pilot question: §5).

## 4. Gap labelled: the pitch benchmark has no held-out data

The detector's December fixes were found with the Vocadito benchmark and measured on the same 40 recordings
([model card](eval/PITCH-DETECTOR-MODEL-CARD.md), "What changed in December 2026"). An MIR lab would call those
improvements dev-set numbers: tuning and reporting on one set flatters the tuned system, the same caution the card
already gives for picking a voicing threshold on the test set. This change adds that limit to the card's
"Factors, limits" section. **Open:** split Vocadito by singer into tuning and reporting halves, or measure on a
second corpus nobody tuned on (consented learner recordings, as the card already proposes, are the best one).
**Done 2026-12-25** on a second corpus, 16 choristers with a silver reference: [docs/79](79-IMPROVEMENT-LOOP.md)
section 3. The live gain holds at about half the expected size; consented learner recordings are still missing.

## 5. Recommended next, in order of value

1. **Held-out pitch numbers** (§4): one run, no code change; it decides whether the December gains generalise.
2. **Device run** of [PITCH-DEVICE-PLAN](eval/PITCH-DEVICE-PLAN.md) on two phones: latency and automatic gain are
   the largest unmeasured factors between the benchmark and a learner.
3. **Pilot measures for the rest note**: how often it fires, whether learners stop or carry on, and next-day
   self-rated effort (the Carroll et al. measure), added to the pilot's questionnaire.
4. **One session with a blind or low-vision singer** on the pitch exercises before claiming they are accessible.
5. **Day-level pattern** ("two heavy days in a row"): only after (3) shows the single-stretch note is understood.

## 6. Retrospective

- *Predicted failures:* bundle and asset drift after adding a core member; the storage key inventory; the state
  machine atlas. *Observed:* all three, plus a complexity breach in `PracticeEngine.stop` (16 > 15), fixed with a
  helper instead of a baseline exception, and the Stop toast hiding the note, fixed with the card line.
- *Shared paths checked:* every place the engine's frames go (the pitch picture runs on the same frames, so it was
  not hooked a second time; the standalone pitch picture loop has no caller, `docs/state-machines` P13); profile
  deletion; sync (the key is not in the synced bag).
- *Simulated drift:* malformed, foreign-version and yesterday's bags; a profile switch mid-stretch; a stalled tab.
