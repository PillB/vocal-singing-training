# Honest microphone scoring in a real room

Evidence date: 2026-12-07 UTC. Source baseline: main `1421c88` (PR #54
merged). Thread 4 of the 2026-12-07 quality audit ("Make mic scoring honest in
noise"; critic gaps 5 and 8, noise plan steps 1 and 4). Code:
`js/noise-guard.js`, `js/piano.js` (turns), `js/practice-engine.js`
(`inputProcessingOf`), `js/app.js` (the room section), `js/practice-modes.js`,
`js/scenes/resonance.js`.

## What was wrong (observed root causes)

| # | Screen / exercise / mode | Observed (main) | Expected | Root cause |
|---|---|---|---|---|
| 1 | Cockpit, s2 solfège chords (`pitchChord`), s13 arpeggio stones, s3 song (`pitchSong`), s4 trills (`sovtFlow`) | The loop's piano at −20 dB under a voice, **nobody singing**: 5 of 6 notes landed, 31.9 % of frames added in-tune time, "5" saved to the rating (s13: 4.4 %). `tests/noise-bleed.spec.js` on main. | ≤ 2 % of frames, no note landed or saved. | The app asks for no echo cancellation (it changes pitch and level), so a speaker's piano reaches the microphone, and the pitch read there is the very note the loop asks for. |
| 2 | Every loudness mode (volume steady, ladder, energy match, swells, onsets, story peak) | Only automatic gain and noise suppression marked input processed. Echo cancellation `"all"` (Chrome 141+), Safari's plain `true`, `voiceIsolation` (ChromeOS) and the bare `{ audio: true }` fallback kept their level scores. | All of them processed; level scores dropped and said so. | `_noteInputProcessing` read two flags. |
| 3 | Resonance modes (vowel ladder, resonance zone, placement A/B) | A Bluetooth call microphone (8 kHz, 300–3400 Hz) reaches the page at 48 kHz and passed the `sr < 16000` guard: brightness (2–4 kHz) and formants (to 4.8 kHz) were read from a band that is not there. | No such reading from a call microphone, and the learner told why. | The sample rate is the context's, not the microphone's. |
| 4 | Every exercise | No advice on the room; nothing stopped a learner turning the speaker up, which makes 1 worse. | A short setup guide; never "turn it up" or "sing over the noise". | Missing. |
| 5 | iPhone, any piano exercise with the microphone | Some iOS versions route output to the call earpiece while the microphone is open with echo cancellation off ([WebKit 326286](https://bugs.webkit.org/show_bug.cgi?id=326286)): the piano is barely audible. | Ask once; if not heard, wired earphones or an iOS update. | Platform bug; the page cannot see the route. |

## Routes compared (before editing)

**Piano bleed.**
- *A. Gate every frame on `VTPiano.isSounding()`.* An expert rejects it at
  once: a loop is "sounding" from its first note to its last, so every loop
  mode would score nothing. The brief forbids it.
- *B. Turn echo cancellation on in loop modes.* Rejected: Chrome's and
  Safari's cancellers add nonlinear suppression and AGC-like gain that
  change the very level and onset the modes measure, and a canceller that
  only cancels peer audio (`"remote-only"`) does nothing for local playback.
- *C. Subtract the piano (known reference) from the microphone.* Needs the
  room's impulse response and drifts with the phone's position; a
  half-converged filter leaves the target note in, which is the defect.
- *D. (Selected) Check, then fall back to turns.* Before the first loop of an
  exercise, with the learner asked to stay silent, the piano plays the loop's
  first note or chord for 1 s at the loop's own level. Bleed is the detector
  naming a played note on more than 2 % of frames, or the piano coming
  within 6 dB of the detector's own floor (so one more step of MIC
  sensitivity or a louder chord does not cross it). Until a check passes,
  every loop plays **in turns** (the piano, then as long a silence), and a
  frame earns credit only when no piano note or its 0.3 s tail is in it.
  Trade-offs: the loop starts 1.7 s after Start at each loop exercise (the
  take is live and its clock runs through the check, as it runs through a
  reference note; its frames earn nothing then); in turns the
  learner sings after the piano, not with it (a different skill: recall, not
  accompaniment); a phone volume raised after a passed check is invisible to
  a page (the guide asks for half volume or less); the check plays the first
  chord only, and a later, higher chord may bleed more than it (6 dB margin).

**Processed input.** *A. A whitelist of "clean" settings* rejected: browsers
leave flags out. *B. (Selected) Count every processing a browser reports,
plus the bare request, whose defaults turn them all on.* Trade-off: a browser
that honours `{ audio: true }` with nothing on is still treated as processed
(conservative; pitch and timing keep scoring).

**Narrowband.** *A. Keep the sample-rate guard* fails by construction (48 kHz).
*B. Track label ("Hands-Free", "AirPods")* rejected: localized, absent before
permission, and wideband headsets share names. *C. (Selected) Hear the band.*
Over the voiced frames, 4.5–7 kHz against 0.3–4 kHz (a good resampler leaves
nothing there) **or** a notch at the codec's band edge, 3.6–4.4 kHz far under
4.5–7 kHz (a crude, linear resampler mirrors 1–3.4 kHz up there, but cannot
fill the edge). Trade-off: about a second of voice before the verdict, on the
first take with a new microphone; the verdict then holds for that microphone.

## What ships

- **Bleed guard** (`js/noise-guard.js`, `window.VTNoiseGuard.bleed`): states
  `unchecked → checking → clear | bleed`, plus `unchecked` with reason
  `unsure` (a voice in the room during the check, or nothing to play). Reset
  on a device change, a MIC gain raised past the check's headroom, a new
  exercise, a Stop during a check, and *Comprobar de nuevo*. A passed check
  that lapses mid-loop stops the loop, checks again and restarts it.
- **Turns** (`js/piano.js` `playProgression({ turns })`): each chord or note
  is followed by an equal silence; `soundsNow()` answers from each
  scheduled note's own span, so the silences are the learner's
  (`isSounding()` keeps main's meaning: from the first note to the last). The chord picture (`pzChord.sched`) lays each
  event out over both halves.
- **The frame the take may count** (`app.js heardFrame`): while a loop's
  piano can be in the microphone and no check has passed, the frame's pitch
  and sound are taken out before the mode, the highway and its game see it;
  the level meter still reads the microphone. The pitch picture is told so
  (`pushFrame(…, { pianoTurn })`): a frame with no pitch otherwise falls back
  to the engine's own reading, which would be the piano's. A hold the engine logged while
  the piano sounded into it is not saved (`holdHadPiano`). Reference notes
  without a loop are unchanged (their modes already wait for the piano).
- **Processed input** (`inputProcessingOf`): reasons `agc`, `ns`,
  `voiceIsolation`, `ec` (any echo cancellation but `off`/`none`, including
  `"remote-only"`, since its canceller still runs) and `fallback`; logged
  as `[VT] microphone input {attempt, processed, reasons}`. A narrowband
  verdict also marks the frame processed. Loudness modes keep counts that are
  timing (breaths, ladders) or pitch (pitch at a swell's peak) and replace
  their level numbers with "volumen sin medir: el micrófono llega procesado…".
- **Narrowband probe**: 4.5–7 kHz measured against 2–3.4 kHz, the band just
  under a call microphone's edge, over the voiced frames that have sound
  there (`BAND.reachDb −45`; a hum, a pure tone or a demo heard through a
  speaker leaves the verdict open). `BAND.narrowDb −50`, `BAND.notchDb
  −12.5`, measured on all 40 Vocadito excerpts (below). The resonance kit reads the band through
  `VTNoiseGuard.input.band`; `brightnessDb` and `formants` return null on a
  call microphone and still refuse a band above half the rate. A one-time
  message says brightness, vowels and loudness are not measured and why.
  The kit's `formants` is a wrapper, `formantsHeard`, that checks the band and
  then calls the LPC reader. The reader's own text stays byte-identical to
  the one docs/72 validated on the Hillenbrand vowels, because
  `formant-validation` hashes it. Its own `sr < 16000` line stays inside as a
  rate floor; the band check in front of it is what turns a call microphone
  away. Trade-off: splitting the 31-branch reader into small helpers would
  have cleared a complexity exemption, but it would also have voided the
  measured hash and needed the Hillenbrand run again, for a change that
  moves no number. We kept the measured reader.
- **Prepara tu espacio** (folded, the first section of "Pasos y consejos";
  the stage's "más" link and the room's note open both): 15–20 cm, wired earphones,
  TV/music/fan off, piano at half volume or less (WHO safe-listening advice:
  about 60 % of maximum), "No cantes por encima del ruido" (the Lombard reflex
  starts at about 43 dB(A) of background noise in singers,
  [Bottalico et al. 2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5612409/)).
  The earphone and volume lines show only where a piano plays.
  Trade-off: a folded line under the stage was easier to find, but it
  pushed "¿Cómo te fue?" 38 px off the first screen after Stop, and Tab
  reached it under the sticky stage (WCAG 2.4.11). Inside the card it costs
  one tap more; the note offers it whenever the loop plays in turns.
- **The loop's options are read after the check.** The take is not live
  during the 1 s check, so a mode or progression chosen then is applied to
  nothing; the loop reads the options once the check is over (NGU6).
- **iPhone question**, once a visit, at the first take with piano and
  microphone: "¿Oyes el piano?" → "No lo oigo" → wired earphones or update
  iOS. Never "louder". NS, AGC and voice isolation stay off in every request.

## Measurements

**Bleed** (`tests/noise-bleed.spec.js`, Chromium, fake microphone = the app's
own piano master at −50 dBFS while a note sounds, 20 dB under a −30 dBFS
synthetic voice; the level is measured in the page, 75th percentile within
±4 dB of −50):

| Scenario | Main | This change |
|---|---|---|
| s2, nobody singing | 31.9 % of frames credited, 5 of 6 landed, "5" saved | ≤ 2 %, 0 landed, nothing saved, no hold logged; check says bleed; note says "turnos" |
| s13 stones, nobody singing | 4.4 % | ≤ 2 % |
| s2, voice a semitone off | ≤ 5 % (passed on main too) | ≤ 5 %, 0 landed |
| s2, voice on the note | landed | landed ≥ 2 in its turns over 24 s, saved count = landed at Stop; its unbroken hold across the piano's notes is not logged (the wired run below logs it) |
| s2, no bleed (wired earphones) | landed | check clear, loop plays along, landed ≥ 2, > 15 % (≈ 30 % is the ceiling: 1 s held of each 3 s chord) |
| s2, learner sings through the check | — | check unsure, turns, still lands |

**Narrowband** (`qa/eval/narrowband-probe.mjs`, result
`docs/eval/narrowband-vocadito.json`; Vocadito, Bittner et al. 2021,
[zenodo 5578807](https://zenodo.org/record/5578807), 40 excerpts, 29
singers): 4.5–7 kHz vs 2–3.4 kHz over the frames with sound under the edge
(99.2 % of the frames examined, at least 127 an excerpt), full band −21.2 dB
at its lowest, a 16 kHz wideband headset the same, the 8 kHz path with a good
resampler −77.7 at its highest; edge notch, full band −8.4 at its deepest, wideband −8.2, the 8 kHz
path through linear interpolation −16.3 at its shallowest. Every full and
wideband excerpt reads full and keeps its brightness readings; every 8 kHz
excerpt, either resampler, reads narrow from its first verdict and gives no
brightness or formant reading. The old `sr < 16000` guard passes all 80
narrow ones (they are at 48 kHz).

## Tests and mutants

- Node: `noise-guard` (19), `input-processing` (15), `resonance-band` (3),
  `narrowband-calibration` (3), `noise-copy` (3), `chord-turns` (2). Set
  `noise` in `qa/mutate.mjs`: 34 mutants, 34 killed (2.7 s each locally; its
  own CI job, since in the contracts step it took that step's estimate to
  12.8 of 25 minutes),
  one per processing flag, per loudness mode, per check rule, per band rule,
  the restored `sr < 16000` guard, the chord cockpit's layout in turns, and
  the five found merging main (below), and a check judged on a note a
  piano Stop cut short (NG34).
- Browser: `tests/noise-bleed.spec.js` (18). Set `noiseui`: the frame not
  taken out, no check, no turns, the note never shown, a hold the piano
  sounded into going to the hold history, the loop playing the options read
  before the check, the guide opening inside a folded card, the iPhone
  question and the note open together, the folded note over the menus, an
  open card reaching the bottom rail, Start going live only after the check,
  a changed option's loop or a ▶ pass playing over the check's note, and the
  iPhone question opening during the check, either side of the hand-off
  that keeps a taken-out frame off the pitch picture, and the check's own
  frames let through while no loop plays yet, and the room's note over the
  sound-paused banner, an option hot-applied during the check answering
  before its loop sounds, the Start's older loop playing instead of the
  newer one, the deferred loop playing after a piano Stop, and every
  option changed later in the take checking the room again, and the
  sound-paused banner staying once the sound is back. 22 mutants
  (NGU6, the loop read before the check, retired: that code is gone and
  NGU12 and NGU20 cover the same promise), 22 killed (13 s each locally).
- Moved from the browser set to Node: the chord picture laid out without the
  turn and the chord lost as the loop goes into turns both survived the
  browser run. The on-pitch voice follows the app's own target, so it lands
  whatever the cockpit's layout says, and whether the first chord is lost
  depends on where the cockpit's 500 ms layout clock falls. `chord-turns`
  drives that race on a clock: the first chord picked up under the old
  layout, then laid out again; both mutants turn it red every time.
- Copy: no page or script string may say "sube el volumen", "turn it up" or
  "sing over the noise"; the guide must say the opposite (red on the
  mutant that writes "Sube el volumen" into the iPhone answer).

## Red-team passes (round 1)

1. **Malformed and adversarial input.** A learner humming during the check →
   `unsure`, turns, not `clear` (test). A fan in the room → its level is
   subtracted before the headroom (test). No piano context, or nothing to
   play → `unsure`, turns. `echoCancellation: "off"` → not processed (test).
2. **State, races, interruptions.** Stop during the check → token changes, no
   verdict, `unchecked/stopped` (test); a device change or MIC raise during a
   live loop → the loop stops, the room is checked again. The chord sounding
   when the loop goes into turns is picked up again (`refresh` clears
   `lastLanes`; mutant NG28, `chord-turns`).
3. **Accessibility and occlusion.** The note is `role=status`; its ✕ moves
   focus to "?" and back; the turn word is visual only (the piano itself is
   the audible cue). The iPhone card moves focus to "Entendido". The note
   sits at the stage's top like the microphone notice, the iPhone card at its
   bottom, so the two never overlap.
4. **Numerical and scientific.** Folded ±50 c naming (an octave of the note is
   the note); the 6 dB margin is one MIC step and a louder chord; the notch
   and band thresholds sit 3.8–15 dB inside a gap measured on 40 real
   recordings, held by a CI test. The narrowband verdict is a heuristic
   about the input chain, never about the voice.
   A tautology found on the way: the spec asserted s2's saved longest hold
   was 0, but s2's form has no longest-hold field, so it read 0 whatever
   happened. It now reads the hold history the app writes, with the wired
   run as its control (≥ 1 hold), and the mutant that drops the piano check
   on holds turns it red.
5. **Integration, privacy, CI.** No new dependency, no network, no inline
   script (CSP); the probe's FFT stops after 400 frames. Asset versions
   bumped. Both mutant sets are in CI (`noise` in contracts, `noiseui` in
   the browser matrix).

## Red-team passes (round 2: the check inside a live take)

1. **Malformed and adversarial input.** A learner who sings through the
   check in a noisy room: the check is `unsure`, the loop plays in turns,
   and the seconds before the verdict hold nothing (0 ms voiced at the
   verdict, test; NGU17). The fake microphone that sang through the check
   in `marketing-claims` was itself the adversary: it made the loop play in
   turns, by design.
2. **State, races, interruptions.** A mode changed during the check: its
   loop is the one that plays, once, after the note (NGU19, NGU20). A ▶
   pass during the check: it plays once the room was heard, and as without
   a check it replaces the loop that waited. Stop piano during the check:
   nothing plays after it and the cut note is not judged (NGU21, NG34). The
   retry and re-check buttons stop the piano before they ask for a loop, so
   their own request is not cut by their own Stop; retry is refused while
   a check runs. Residual, on the safe side: a Stop and a new loop within
   the same 1.7 s leaves the room unchecked, so that loop plays in turns
   until the next loop checks again; nothing earns credit while it does.
3. **Accessibility and occlusion.** The iPhone question no longer opens over
   the note that asks for silence (NGU14); the note and the question wait
   under the sound-paused banner, whose "Restore sound" is the one thing to
   do then (NGU18, at 320×568, 568×320 and 844×390).
4. **Numerical and scientific.** The early answer is given to Start alone,
   so "applied" means heard for every other caller; the practice clock
   starts at Start as on main, and the 1.7 s of the check count as practice
   time with no score, the same as the piano's turns.
5. **Integration, CI.** No new dependency or inline script. Every test this
   round added turns red on its mutant (above); MK79 and MK83, the Start
   timing set's, were re-anchored to the new code and still turn red. The
   full Chromium suite ran on the fix and on `fdb367a` as its control
   (below).

## Shared-path regressions found by the focused suites

Six browser tests that pass on main failed here; each was a real effect of
the change, not a flake (rerun alone, same result):

- A loop now starts after the 1 s check, so tests that pressed Start and
  sang or hot-applied an option 250–400 ms later met the check. The shared
  voice helper now sings once the take is live and the check is over (a
  learner who keeps the silence the check asks for), and the hot-apply test
  waits for the loop. The product side of the same finding: options chosen
  during the check were dropped (fixed above).
- **Start went live only after the check** (reported by the score-integrity
  thread on #108 after merging it: `ab-events` "first_win is sent at all").
  Observed root cause: Start awaited the whole sound start, and the loop's
  sound now awaited the 1.7 s check, so `practiceLive` stayed false through
  it. Tests that time a take from Start on the page's clock (`page.clock`)
  jumped the clock during the check and timed almost no practice, or with a
  paused clock never saw the take go live. Front-run on Chromium before the
  fix: 42 more tests in 6 specs failed the same way (`practice-hidden-time`
  QA-77/79/86/92/96 and the rate ladder, `learner-flows` FLOW-10,
  `class2-journey`, `marketing-claims` ×4, `production-contracts:37`,
  `usage-calendar:109`); all pass on the base `fdb367a`. Routes compared:
  *A (selected)* keep main's contract, Start goes live at once, and run the
  check inside the live take (its frames are already taken out while it
  runs); *B* keep the delay and teach every test helper to wait, rejected:
  it moves the practice clock's start for every learner and every caller
  that reads `practiceLive`, and the 42 tests are the contract, not a
  harness detail. Fix: `playLoopAndSee` answers as the check's note is
  scheduled (`loopTurns`'s `onCheck`) and the loop follows on its own; a
  loop hot-applied during the check, and a ▶ pass, wait for it
  (`bleedCheckOver`), so nothing plays over the note the room is judged on.
  Found in review of the fix: the iPhone question, asked as the take goes
  live, would now open during the check, hide the note that asks for
  silence and invite an answer over the check's note; it is asked once the
  check is over, with the loop playing (NGU14). The merge train asked what
  happens to the seconds sung before the verdict now that the take is live
  through the check: they are taken out like the piano's (`pianoTakenOut`
  holds every frame while the status is `checking`). The sing-through test
  now reads the take as the verdict lands, in a noisy room with the voice
  from the first frame: the picture's voiced time is 0 ms (1613 ms with
  NGU17, which lets the check's frames through while no loop plays), no
  hold, no note. The mode's hold is 0 either way, since it has no target
  before the loop's first chord, so the picture is the reading that turns
  red.
  `marketing-claims` asserted the loop the instant the take was live and
  its fake microphone sang through the check (so the loop played in turns
  and the mode was handed silence in the piano's turns, by design): its
  fake microphone now keeps the check's silence, and its `hears` waits for
  the check before it asserts the loop. NGU11–14 and the re-anchored MK79,
  MK83 and NGU6 turn the new tests red.
- **The room's note over the sound-paused banner** (#104's CI on
  `b1bbf67`: three `safari-mobile-recovery` tests that pass on main). The
  note took the stage's card place with the iPhone question, one at a
  time, but the banner was left out: at 320×568 and 568×320 its buttons
  sat under the banner, and with the stage scrolled under the header the
  note's text lay over "Restore sound". Without a fix two tests fail every
  run and the third 3 of 3 here. While the sound is paused the banner is
  the one thing to do and no piano sounds, so the note and the iPhone
  card wait under it, in CSS, however the banner was raised (a test sets
  its `hidden` directly). The noise-bleed card test now raises the banner
  over the note (NGU18).
- **The full Chromium run on the fix (`668c490`): 2850 passed, 14
  skipped, 9 failed** (54 min). Three were the banner above. One,
  `rt2-p2-privacy-recipients:105`, fails the same way on the base `fdb367a`
  (the privacy page named an email provider `wrangler.toml` leaves off) and
  passes once #82's head `9b91ec79` is merged in, which fixes it: not this
  change. Five were this change, all where the check now runs inside a live
  take (`audio-regression:226`, `full-journey:199`, and three
  `safari-mobile-recovery` tests at :354, :490 and :529). Observed root
  causes, one per path:
  - An option changed during the check (`_hotApplyPromise`) took the early
    answer meant for Start and reported "applied" as the check's note was
    scheduled, 1.7 s before its loop sounded; a caller that then read the
    loop saw none. Only a Start takes the early answer now
    (`state.practiceStarting`); a hot-apply settles when its loop sounds
    (NGU19).
  - The Start's loop and the hot-applied one both waited for the check and
    both played after it, the older last, so the loop played the mode the
    learner had just changed away from. Without a check a newer request
    replaces the older loop at once; now only the newest request plays
    after the check (`state.loopAsks`, NGU20).
  - A piano Stop (Stop piano, Auto unticked) during the check stopped the
    note, but the loop waiting for the verdict played after it anyway, and
    the check judged a room from a note cut short: silence after the Stop
    reads as a clear room. The deferred loop now yields to a Stop
    (`VTPiano._stopGen`, NGU21), and a check whose note was cut is not
    judged: the room goes back to unchecked ("stopped"), so the next loop
    checks again (`cut`, NG34; the same silent room with the note whole is
    clear).
  - The test at :354 counted the drill's four piano waits only while Start
    was still starting. The fourth, the piano's own before the loop's first
    pass, now comes in the live take after the check (route A above), so
    the counter never reached 4 and the test held nothing: it now counts
    from Start until the loop plays, live or not. Its assertion (nothing
    plays after the Stop) is unchanged.
  Routes compared for the first three: *(selected)* keep Start's early
  answer for Start alone and make every later request settle on its own
  sound; *rejected*: give every caller the early answer and teach the tests
  to wait for the loop, since "applied" would then not mean "heard", and a
  learner who changes the mode during the check would hear the old one.
  All five pass on the fix, with the 17 noise-bleed tests.
  Two of the new tests then failed on a busy machine (the full suite
  running beside them): the press sent by the test after it saw the check
  begin (▶, Stop piano) landed after the check's 1.7 s, 2 runs in 12, and
  their controls said so. The press now comes from the page's own timer
  200 ms into the check, which falls before the check's end; 16 of 16 under
  the same load, and NGU13 and NGU21 still turn them red.
- **The full Chromium run on the round 2 fix (`c225a1b`): 2859 passed, 14
  skipped, 1 failed** (55.8 min, 3 workers). The one,
  `class-safety:86` (Clase 2's control, step 4's rating still hidden after
  three Next presses), did not come back: its spec passed 52 of 52 alone on
  the fix and 52 of 52 on `fdb367a`, and the test itself 18 of 18 at 6
  workers on each. It failed at 18:45, while 4 more browsers of mine ran
  beside the suite's 3. Its root cause is not verified; the lesson has no
  chord loop (`noProgression`), so no room check runs in it.
- **Boot and Start time** (asked by the merge train: across group 5's links
  each exercise booted about 14 % slower than on `fdb367a`, and
  `phone-fit:474`, every pitch exercise in English on an iPhone mini, ended
  at 239.5 s of its 240 s on macOS in #104's run, which ran round 1's
  `b1bbf67`). Timed here one at a time, 1 worker, nothing else running,
  twice each: the fix 19.1 s and 18.5 s, `fdb367a` 18.9 s and 18.5 s,
  round 1 24.2 s and 24.3 s (+30 %). The cost was round 1's Start, which
  waited for the 1.7 s check before the take went live in every exercise
  with a loop, and the test waits for live at each one; round 2 removes it.
  `noise-guard.js` adds 16 KB to the core bundle (902 to 918 KB); within the
  runs' spread it costs nothing measurable, so no lazy load is needed.
- **Two older mutants survived round 2** (#104's gate on `d65e2357`, set
  `controls`; both killed on #82's `2acf158e`, both surviving on `7b2e9da`):
  - SB1 (the sound-paused banner shown without being placed). Killed up to
    `668c490`, surviving from `2766c90`, which hides the room's note under
    the banner. Observed: as the banner comes up the note gives way to it,
    a rail of the stage changes size, and the rail watch places the banner
    a frame later, so the test, reading the banner after it showed, never
    saw the show's own placement. The banner tests now also read it in the
    task that shows it (a MutationObserver on `hidden`), as
    `holdSoundBanner` keeps the other triggers out; under SB1 it covers Stop
    and the MIC slider at 568×320 and the octave buttons at 320×568.
  - MC7 (a replaced Start goes on past its progression's resume). Reported
    killed up to `2766c90` and surviving from `e3d31db`. Observed here: at
    `2766c90` the orphan run fails the same three tests (:354, :490, :529)
    with and without MC7; they are three of the five that `e3d31db` fixed,
    so that kill was not MC7's. Since round 2 a stale request that gets
    past the resume meets `loopTurns`, which returns at once in the orphan
    tests' next take (a breathing take runs no practice engine), and then
    the `current()` test after it: nothing plays, so MC7 could not be seen
    there. Where it can be seen: a next take that plays a loop of its own,
    let go during that take's check. The stale request takes the newest
    ticket, and the next take plays no chords at all. New test in
    `safari-mobile-recovery` ("the next take keeps its loop…"), red under
    MC7 with `loop: false, played: []`. A second guard inside `loopTurns`
    was rejected: it would make MC7 equivalent, not tested.
- **`safari-mobile-recovery`'s "a piano option changed, then a Start
  replaced while its recovery waited" failed once on WebKit** (group 6's
  run, `aa61e49`): the held resume never came within the poll's 5 s.
  WebKit is not installed in this container, so it was not repeated
  there. On Chromium, 30 runs each, all passing: the hold came 1565 to
  1728 ms after the option change here, always with the room's check
  running, and 14 to 73 ms on `2acf158e`. The test changes the option
  the instant the take is live, inside the check, so here its loop, and
  the recovery the test holds, wait for the verdict; the poll kept 3.3 s
  of its 5. Asked by the merge train whether that wait is right for a
  learner: yes, and only there. The check judges the room by playing the
  piano: a loop starting inside its 1.7 s would sound over the note it
  measures and over the silence after it (NGU12), and starting the check
  again for the new options would make the learner wait longer, not
  less. The wait is bounded by the check, happens once per exercise in
  the first 1.7 s of a take, under the note that asks for silence, and
  "applied" is said only when the loop sounds (NGU20). Later in the take
  an option applies at once, with no new check: a new test changes the
  mode after the verdict and needs its loop within 800 ms and no status
  change (NGU22, every change checking the room again, turns it red). The
  WebKit test and its progression-wait twin now wait for the verdict
  before their 5 s wait for the hold, so that wait keeps all of its time;
  held in the runner, nothing waits for the room and it is unchanged.
  The mode-during-check test now chooses its mode from the page's timer,
  as ▶ and Stop piano do (same load flake class).
- **Both of those tests then failed on WebKit with 4 workers on 4 CPUs**
  (the first-run thread: the option test 8 of 8, the stale-Start test
  once; both 12 of 12 at 2 workers). Reproduced here on Chromium by
  slowing the page's CPU (`Emulation.setCPUThrottlingRate`): at ×16 three
  of six failed, at ×30 six of six. Observed: on a slow page the check
  gets 2 to 10 of the note's frames, under its 12, and ends unsure; the
  loop then plays in turns, which is the product's answer to a stalled
  clock. Two harness faults met that path. The option test's fake
  context said "suspended" to one read only; in turns the loop's frames
  read the state first (`soundsNow`, through `creditable`), so the
  recovery saw a running context and never asked to resume. The fake now
  stays suspended until something resumes it, as a real context does.
  The stale-Start test demanded a clear verdict as its control; it now
  waits for the check to end, whatever it concludes, since the loop it
  is about plays either way. Both say the room's status, reason, verdict
  and frames when they fail. After: 8 of 8 at ×16 and at ×30; controls
  still kill every mutant. Not run on WebKit here.
- **The "one card at a time" test failed once on main** (run
  49429291440 on `4b3ed34`, 740×360: "Restore sound is on top" false;
  here 4 of 20, once at "the room's note waits under the sound banner").
  Root cause, a race in the test: it raised the sound banner by setting
  its `hidden`, as if the sound had paused, while the context still ran.
  A Start click asks the piano for its state 2 s later
  (`audio-recovery.js`), and a running context takes the banner down.
  Since the room's check went inside the take, the test raised the
  banner 1952 to 2029 ms after Start, either side of that ask; judged
  after it, the old test failed 4 of 4. The product did what it should:
  the sound was never paused. Fix: the test pauses the sound as a real
  interruption does (the context reads "interrupted" and the piano says
  so), waits for the app's own banner, judges it after Start's ask, then
  lets the sound back and needs the banner gone and the note back. 20 of
  20, and 112 of 112 across this spec and `safari-mobile-recovery` twice
  at 4 workers. New mutant NGU23 (the sound back, the banner stays)
  fails at "the banner goes with the sound back"; NGU18 still fails at
  the note. Routes rejected: a longer wait before judging (still a
  banner the app had no reason to keep, and a race moved, not removed);
  making Start's ask leave a hand-raised banner alone (a product change
  to suit a test, and it would keep a stale banner over a running piano).
- **"A piano option changed just before Stop… leaves the stopped page
  silent" failed on mobile-safari twice** (main's push run 49475868475 on
  `15ca726e`, and group 7's gate on `1f405086`, run 49483884969): played
  `["chords prog1"]` and one chord change where none were expected. The
  trace says when: Playwright's click on Stop waited 1.7 s for the button
  to be stable on a busy WebKit page, and the room's check ended inside
  that wait. The take's own loop, which waits for the check, started then
  with the room clear, 0.4 s before the Stop landed (the turns lane shows
  in the frame before the click). The test had marked "after the Stop" a
  step before the click, so it counted that loop as played after it. At
  the end nothing sounded: no loop, no voices. The option held on the
  session, released after the Stop, played nothing. Reproduced on
  Chromium by holding the click back 2 s: CI's exact result, 3 of 3, with
  the loop asked for 370 ms before the Stop. So the fault is the test's;
  the product did what a learner should hear, the take's loop until Stop
  and silence after it. Fix: "after the Stop" now starts at the Stop's
  click (a capture listener), and the test is two. With the loop playing:
  the room heard, the loop sounding, an option changed on a held session,
  then Stop. During the room's check: from the page, 100 ms into the
  check, an option on a held session and then Stop, so no wait of the
  runner can let the check end first (its control: the Stop lands while
  the room is being checked). 10 of 10, and 6 of 6 with the page's CPU
  slowed ×16 and ×30. MC10 (the option played after the
  Stop) turns both red. A take's loop waiting for the check has two
  guards against a Stop during it, the take's ticket after the check and
  the piano's Stop count inside it; each alone keeps the page silent, so
  MC18 removes both (`also`), and only the during-check test turns red
  (the loop sounds on the stopped page, 96 voices). Routes rejected:
  waiting longer before Stop (a race moved, not removed); taking the
  option's loop ticket before its held session resumes, so the take's
  loop yields to it (a product change: while the session is held, the
  take would play no loop at all, and none if the resume fails).
- **The pitch picture scored the piano** (found by Codex reviewing #111,
  traced by the score-integrity thread). `pianoTakenOut` handed the picture
  frames with no pitch, but `pushFrame` scores the engine's own reading
  (`_scoreableExternalPitch` → `scoringPitch`, so a grace-held label never
  earns a point), and that reading was the piano's. With nobody singing and
  the piano at −50 dBFS, the picture counted 7.7 s voiced in 16 on s2 and
  5.9 s on s13, drew the piano as the learner's line and ticked its game;
  the estimate it saves from 1 s voiced could rate a take. Front-run: no
  other code reads the engine's pitch behind the take (`scoringPitch` has
  one caller; the range adapter and the modes read the frame). Fix: the
  take tells `pushFrame` the frame was taken out, and it scores nothing;
  every other frame keeps the grace-hold rule. Tests: the picture voiced on
  at most 2 % of a silent run (s2, s13), and more than 3 s for a voice on
  the note in its turns; NGU15 and NGU16 break each side alone.
- The resonance voices (`qa/voices/resonance.js`) left 4.5–7 kHz 96 dB
  under 0.3–4 kHz, darker than the 8 kHz call path; the probe called them
  narrowband and hid the vowels. Real singers read −41 to −21 dB. The
  fixture now has aspiration at −36 dB (inside that range); its formants
  read as on main within 5 Hz. At the median (−32 dB) the app's formant
  reader took the noise for U's F2 (2570 Hz for 780): a residual of the
  reader on breathy dark vowels, outside this change. The vowels test now
  also asserts the band is full.
- The guide under the stage: the rating question and focus findings above.
- Merging main with #67 brought `formant-validation` (docs/72), which
  hashes the LPC reader's source. This branch had split the reader into
  helpers to take the band; the hash test turned red (`8c8f99b6…` against
  the measured `d69eaaff…`). The reader is back to the measured text and
  the band check moved into the wrapper in front of it (above). NG13 now
  removes that check and still turns `resonance-band` red.
- #67's class lessons, run on this branch (95 browser tests), turned red in
  13. Every one passes on main; every one was this change:
  - Their demo voice (`class-kit.js voiceSeg`) moved the piano's
    `soundingUntil` itself, and `isSounding` here asked each note's own span
    (so a loop in turns has silences). The demo was silence to every bleed
    check. The piano now has `markSounding(from, to)`; its notes and the
    demo both use it (NG29, a Node test that loads the real piano and kit).
  - After main's later merge, one twang test failed 3 runs in 13 here and
    0 in 24 on main. Root cause: four lessons stop the piano on Next only
    when `isSounding(0)` says it plays, and the note-by-note answer said
    "silent" in a gap of the demo, so the rest of the demo played into the
    next step and the learner's take was heard as the piano. `isSounding`
    is main's again (scheduled to the last note's end, gaps included); the
    bleed check asks a new `soundsNow`, the note-by-note answer (NG32, NG33).
    Fixed, the same test passed 16 of 16.
  - The probe took the vowel lesson's synthetic voice, the scale lesson's M
    hum and the twang lesson's speaker tone for a call microphone. The
    vowel voice was as dark as the resonance voice above, and now shares its
    breath noise (`h.aspirate`, `qa/synthetic-voice.js`). The hum and the
    tone were a flaw in the probe, not the fixtures: measured against the
    whole voice, a dark sound's empty top reads like a cut one, and a real
    learner humming an M on a phone could have lost the readings. The probe
    now reads only frames with sound under the edge and measures the top
    against that band; re-measured on Vocadito (above), still all 40
    separate. NG30 (no gate) and NG31 (the top against the whole voice) turn
    the new hum, tone and dark-voice tests red.
  - Not measured: a real hum through a real phone. The test hum falls 18 or
    24 dB an octave above 320 Hz; a real nasal murmur's slope is the open
    question, and the gate is what keeps a steeper one out.

## Aesthetic passes

1. **Desktop 1280×800.** The expanded note sits at the stage's top like the
   microphone notice; ✕ folds it to "Escucha / Tu turno ?". Found: the
   folded pill sat over the "Acordes" menu. Fixed: folded, it sits under the
   top rail (`--rail-t`); the spec now checks both menus are clear (NGU9).
2. **Phone 390×844, 375×667, 320×568, and 740×360 on its side.** Found: the
   iPhone question sat over Stop at the stage's bottom, and the room's note
   was open above it at the same time, so two cards covered most of the
   stage. Fixed: one card at a time (the note waits for the answer, NGU8),
   both in the top slot, and neither reaches the bottom rail (a long text
   scrolls inside the card; NGU10, checked at 390×844 and 740×360).
3. **200 % zoom (640×400 CSS px, keyboard).** The note ends above the rail;
   its two actions and ✕ are reachable by Tab; "Prepara tu espacio" reflows
   with no horizontal scroll (scroll width = viewport width).
4. **English.** "Listen / Your turn", "Check again", "Set up your space":
   nothing truncated at either width; the guide's five lines read as the
   Spanish ones.

Round 2 (the check inside a live take), on the fix, s2 with the piano in
the microphone, each in three states: during the check, after it, and with
the sound-paused banner raised. Start was reached as a learner would, by
scrolling just far enough to see it.

1. **Desktop 1280×800.** During the check the header says "En vivo" and the
   clock runs while the note asks for a moment of silence: the count-in
   pattern, nothing contradicts it. After it, the turns note. With the
   banner, only "Reactivar sonido" shows over the stage.
2. **Phone 390×844 and 320×568 (English).** The check's note sits under the
   header, above the chord menus, with Stop in view below it; the iPhone
   card does not open during the check. Found on the way, in the harness,
   not the app: Playwright's own click on Start at 320×568, sent while the
   exercise was still laying out, scrolled the page to its end and left the
   note above the viewport; a learner's scroll to Start leaves it in view.
3. **200 % zoom (640×400 CSS px).** The note covers the top rail's chips
   for the 1.7 s of the check, as the microphone notice does; Stop and the
   prompt line stay in view; no horizontal scroll.
4. **English.** "Quiet for a moment: checking whether the microphone hears
   the piano." wraps to three lines at 320 px with nothing cut.

   Found, not fixed in this round: during the check the tuning corner
   (`#hud-acc`) says "centrado" with nobody singing. It is main's own: a
   readout with no target reads a silence as 0 cents, and its corner skips
   the "nothing heard yet" rule the long readout has, so a hold (s1) says
   "centrado" from Start on main too, measured in both. The check makes it
   visible for 1.7 s at every chord loop's Start, under a note that asks for
   silence. Routes: a fix inside `updatePitchStatsLabel` (complexity 102,
   a legacy exception) makes it an edited function that must come under 15,
   a refactor of the whole readout; clearing `nearest` before the first
   voice changes the label from "Nota" to "Objetivo" too. Neither belongs
   in the Start fix the merge waits on; it is a follow-up with its own test
   (silence reads "—" in the check and in a hold; a voice in the centre of
   its note still reads "centrado").

## Remaining gates (unverified until done)

- The level at the ear and the bleed on real phones: needs Pablo's phones and
  a sound-level meter. The −20 dB scenario is a model, not a measurement.
- A real Bluetooth HFP microphone on Android, iOS and Windows, against the
  probe (the 8 kHz path here is simulated).
- A real iPhone on an affected iOS version for the earpiece question.
- A real learner humming an M into a phone's own microphone, against the
  probe's edge gate (the hums tested are synthetic; Vocadito has no hums).
- Residual: modes with a single reference note (no loop) are unchanged; a
  learner who sings along with a 4 s reference over a speaker still feeds it
  into the mic during the note. Staccato/legato and authority landing are
  timing and pitch based and keep scoring on processed input.
