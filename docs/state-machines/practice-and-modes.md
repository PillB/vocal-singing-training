# A take, its audio, and the exercise modes

This part of the app keeps track of one take: whether the microphone is open and whose it is, what the recorder holds,
how long the learner practised, what the step's timer says, what the mode on screen measured, and what reaches History.
Almost all of it lives in the memory of one tab: the practice engine (`js/practice-engine.js`), the app's `state` object
(`js/app.js:7-81`), each mode instance (`js/practice-modes.js:246-360`, `:11927-11940`), the guided scenes
(`js/scenes/guided.js`), the range adapter (`js/range-adapter.js`) and the piano with the one AudioContext it shares
with the microphone analysis (`window.VTSharedAudioCtx`, `js/practice-engine.js:474-486`). sessionStorage holds no
learner state here, only the test switches `vt_e2e`, `vt_rate_e2e` and `vt_stepdone_e2e` (`rateQuiet` and
`stepDoneQuiet`, `js/app.js:6291-6297`, `:7353-7359`). localStorage holds, per browser and shared by every practice
profile, `vt_mic_sens` (`js/app.js:8475`, `:8483`), `vt_mic_primed_v1` (`js/tour.js:31`), `vt_octave_shift` and
`vt_range_auto` (`js/app.js:433-440`, `:458-459`); and, per profile and synced to the account, `vt_progress_v1`,
`vt_hold_logs_v1` and `vt_days_v1` (`js/storage.js:9`, `:14`, `:20`). A saved take is a row in the IndexedDB database
`vt_recordings_db`, store `recordings`, kept on the device and never uploaded (`js/storage.js:30-32`, `:564-586`). No
machine here writes a D1 table or a KV key itself: the three per-profile keys reach the D1 `progress` row only through
sync (see [accounts-and-sync.md](accounts-and-sync.md), S9). Checked on 2026-11-26 against branch
`claude/project-thread-0x2uc3`, which is main plus the open PR #59; every line number below is that branch's. Every
citation in this paragraph is of commit `7e09247` (2026-12-01), checked again on 2026-12-07, and so are the citations
QA-98 corrected below.

In the diagrams, blue states are written to storage (localStorage or IndexedDB) and white states are held in memory
only. A note in each diagram says whether its states are kept per tab, per browser, per profile or per device. Most
of the defects below are two copies of one state disagreeing: the engine and the page, the take's clock and the
step's timer, a mode's own clock and the app's.

| Machine | Files | Where its state lives | What it decides |
| --- | --- | --- | --- |
| [P1. Microphone session](#p1-microphone-session) | `js/practice-engine.js`, `js/app.js` | tab memory, `window.VTSharedAudioCtx`, `vt_mic_sens` | Whether the take is listening, and to which stream |
| [P2. Take recording](#p2-take-recording) | `js/practice-engine.js`, `js/app.js`, `js/scenes/guided.js` | tab memory (`recChunks`, `recBlob`, `recUrl`) | Whether a take has a recording, and which take it belongs to |
| [P3. Auto-hold detector](#p3-auto-hold-detector) | `js/practice-engine.js`, `js/app.js`, `js/storage.js` | tab memory (`engine.holds`), `vt_hold_logs_v1` per profile | When a held note starts and ends, and whether it is kept |
| [P4. Space sound assist](#p4-space-sound-assist) | `js/practice-engine.js`, `js/app.js` | tab memory | Whether a held Space key counts as sound |
| [P5. Take lifecycle on the page](#p5-take-lifecycle-on-the-page) | `js/app.js`, `js/tour.js`, `js/audio-recovery.js` | tab memory, body classes, `vt_mic_primed_v1` | What the stage offers: Start, Stop, Retry, the rating card, the leave question |
| [P6. Take clock and automatic record](#p6-take-clock-and-automatic-record) | `js/app.js`, `js/practice-days.js`, `js/storage.js` | tab memory (`sessionPractice`), `vt_progress_v1`, `vt_days_v1` | How many seconds of this open count as practice |
| [P7. Step timer](#p7-step-timer) | `js/app.js` | tab memory (`state.timer`) | When the step's time is up |
| [P8. Take player and saved recordings](#p8-take-player-and-saved-recordings) | `js/app.js`, `js/storage.js` | DOM, IndexedDB `vt_recordings_db` | Whether a take is kept on this device |
| [P9. Legacy recorder](#p9-legacy-recorder) | `js/recorder.js`, `js/app.js`, `index.html` | tab memory | Nothing a learner can reach |
| [P10. Audio interruption recovery](#p10-audio-interruption-recovery) | `js/audio-recovery.js`, `js/piano.js` | tab memory, `#sound-blocked` | When a take is ended for a lost input, and when to say the sound stopped |
| [P11. Shared audio context](#p11-shared-audio-context) | `js/piano.js`, `js/practice-engine.js` | `window.VTSharedAudioCtx`, `VTPiano.ctx` | Whether sound and analysis can run at all |
| [P12. Screen wake lock](#p12-screen-wake-lock) | `js/wake-lock.js` | tab memory | Whether the screen stays on during a take |
| [P13. Pitch picture run](#p13-pitch-picture-run) | `js/pitch-visualizer.js`, `js/app.js` | tab memory | Whether the pitch highway draws and scores live frames |
| [P14. Unaided pitch check](#p14-unaided-pitch-check) | `js/pitch-check-ui.js`, `js/pitch-check-entry.js`, `js/pitch-check.js`, `js/storage.js`, `js/sync.js` | tab memory (`st.phase`), `vt_pitch_checks_v1` per profile, synced | Which screen of the 3-minute check is open, and which checks are kept |
| [P15. Voice use and the rest note](#p15-voice-use-and-the-rest-note) | `js/voice-use.js`, `js/practice-engine.js`, `js/storage.js`, `js/app.js` | tab memory, `vt_voice_use_v1` per profile, local only | When a long stretch of voice earns the rest note |
| [M1. A mode under the take](#m1-a-mode-under-the-take) | `js/app.js`, `js/practice-modes.js` | tab memory (`state.modeInstance`, `practiceGen`) | When a mode is mounted, started and asked for its result |
| [M2. Mode instance](#m2-mode-instance) | `js/practice-modes.js` | instance memory | What one mode object has been told so far |
| [M3. Rate ladder](#m3-rate-ladder) | `js/practice-modes.js` | instance memory | Which rung the reader is on, and the minutes it reports |
| [M4. Guided drill and listen-back](#m4-guided-drill-and-listen-back) | `js/scenes/guided.js`, `js/practice-modes.js` | instance memory | Which step a guided drill is on, and which part of the take each step plays |
| [M5. Take ribbon clock](#m5-take-ribbon-clock) | `js/scenes/guided.js` | instance memory | How long a recorded talk was, and where each minute is in the file |
| [M6. Range adapter and octave shift](#m6-range-adapter-and-octave-shift) | `js/range-adapter.js`, `js/app.js` | tab memory, `vt_octave_shift`, `vt_range_auto` per browser | When the material moves an octave |
| [M7. Pitch challenge and listen gate](#m7-pitch-challenge-and-listen-gate) | `js/pitch-game.js`, `js/practice-modes.js`, `js/pitch-visualizer.js`, `js/app.js` | tab memory (`state.pitchGame`, mode state) | When a note counts as matched |
| [M8. Piano](#m8-piano) | `js/piano.js`, `js/app.js` | tab memory, the shared context | What the piano is playing |
| [M9. Placement A/B takes](#m9-placement-ab-takes) | `js/practice-modes.js` | instance memory | Which of two short takes is being recorded or played |
| [M10. Breath pacer and mode ticker](#m10-breath-pacer-and-mode-ticker) | `js/practice-modes.js`, `js/app.js` | instance memory, `state._modeTicker` | Which breath stage is shown, and what drives the frames |
| [M11. Canvas surface](#m11-canvas-surface) | `js/exercise-viz.js` | instance memory | Whether a mode's picture still has a frame or timer queued |
| [M12. Piano play-mode boxes](#m12-piano-play-mode-boxes) | `js/app.js` | DOM checkboxes | Whether the piano plays chords, an arpeggio or one note |

## Practice machines

### P1. Microphone session

**What it is for.** The practice engine owns the microphone stream, the analysis graph on the shared AudioContext and
the frame pump that turns audio into the frames every readout and mode reads. It decides whether a take is
listening. One Start owns it at a time: each Start takes a number (`js/practice-engine.js:610-619`), every await
checks that number is still current (`:500`, `:628`, `:682`), and `stop()` bumps it, which cancels a Start still
waiting on the permission prompt or the graph (`:779`).

```mermaid
stateDiagram-v2
  direction LR
  state "Idle, running false" as Idle
  state "AwaitingMic, prompt up, 30 s cap" as AwaitingMic
  state "BuildingGraph, resume up to 8 s" as BuildingGraph
  state "Failed, lastCaptureError set" as Failed
  state "RecorderFlushing, tracks still live" as Flushing
  state "LiveOnDeadInput, stream null" as DeadInput
  state Live {
    state "Analysing, rAF pump" as Analysing
    state "Paused, context suspended" as Paused
    state "ClockSuspect, stalled 60 ms" as Suspect
    state "ClockFailed, stalled 1400 ms" as ClockFailed
    state "HiddenTab, no frames" as HiddenTab
    [*] --> Analysing
    Analysing --> Paused : context suspended or interrupted
    Paused --> Analysing : context running again
    Analysing --> Suspect : currentTime stops moving
    Suspect --> Analysing : clock moves again
    Suspect --> ClockFailed : stall reaches 1400 ms
    Analysing --> HiddenTab : page hidden
    HiddenTab --> Analysing : shown, open hold closed first
  }
  [*] --> Idle
  Idle --> AwaitingMic : start, new start number
  AwaitingMic --> BuildingGraph : stream for this start
  AwaitingMic --> Failed : refused, busy or timed out
  AwaitingMic --> Idle : stop or newer start, stream released
  BuildingGraph --> Idle : stop or newer start, _releaseStale
  BuildingGraph --> Failed : resume timeout or track ended
  BuildingGraph --> Live : graph built, running true
  Live --> Idle : stop, no recorder
  Live --> Flushing : stop, recorder active
  Flushing --> Idle : recorder stop event
  Live --> DeadInput : recorder stops by itself
  DeadInput --> Idle : stop
  Failed --> AwaitingMic : Retry
  note right of Idle
    Memory only, per tab.
    Statuses mic-ended, mic-muted and input-interrupted
    from Live make the app stop the take, see P10.
  end note
```

**Invariants.**
- At most one Start owns the engine. Holds: a stream granted to a cancelled Start is stopped at once
  (`js/practice-engine.js:626-631`, `:657-662`), and a prompt answered after the 30 s timeout is stopped when it
  arrives (`:461`).
- `running` means a live input this engine owns. Broken after a recorder stops by itself: its stop handler stops the
  live take's tracks and sets `this.stream` to null while `running` stays true (`js/practice-engine.js:750-753`,
  `:760-761`). `stillOwned()` is then false (`:531`), so no `mic-ended` status is sent. See SM-PRA-02.
- No stream is left live without an owner. Broken when the recorder's stop event never comes, because Stop leaves
  the tracks to that event (`js/practice-engine.js:833-836`). See SM-PRA-03.
- A failed input never reports a healthy session (`js/practice-engine.js:508-510`, `:517-528`). Holds for the
  microphone node; the recorder path above breaks the same rule.
- A hold is credited only through its last real voiced sample, whether the take ends, the context suspends, the
  clock stalls or the page was hidden (`js/practice-engine.js:580`, `:781`, `:892`, `:1188`). Holds.
- The engine never closes the shared context (`js/practice-engine.js:828-831`). Holds.

**Talks to, and the copy it can disagree with.** It sends frames, logged holds and the finished recording to the app
(`js/app.js:5280-5326`), its status words to audio recovery (`js/audio-recovery.js:148-164`), and borrows the piano's
context (`js/practice-engine.js:474-486`). Its state is per tab and in memory; only the sensitivity persists, as
`vt_mic_sens`, per browser, read once at load (`js/app.js:8483`) with no storage listener, so two tabs can run at two
sensitivities. The page's `state.practiceLive` (`js/app.js:4521`) is a second copy of "the take is listening", and it
says live while the engine runs over a dead input (SM-PRA-02). Each tab opens its own capture; on iOS a second tab's
capture mutes the first, which reports `mic-muted` after 1.2 s and is stopped (`js/practice-engine.js:539-547`). There
is no `pageshow` handler for a live take, so a page restored from the back-forward cache recovers only if the browser
sends `ended` or `mute`; the inventory could not verify that.

### P2. Take recording

**What it is for.** When a take records (Grabarme ticked, or a profile with `autoRecord`, `js/app.js:5235-5238`),
the engine runs a MediaRecorder on the take's stream, gathers 250 ms chunks and, after the recorder's stop event,
delivers one blob (`js/practice-engine.js:715-776`). It decides whether a take has a recording and which take it
belongs to, through an epoch number and a callback both captured at the start (`:744`, `:749`), and through the
app's check that the view, the exercise and the open the take went live in are still the ones that recorded
(`wireEngineForTake`'s `take.open`, which `goLive` moves to the open it begins after a rating given in the microphone
wait, `js/app.js:5600-5616`, `:5833`).

```mermaid
stateDiagram-v2
  direction LR
  state "None" as None
  state "Recording, epoch N" as Recording
  state "Flushing, stop queued" as Flushing
  state "Delivered, recBlob and recUrl set" as Delivered
  state "DroppedByEpoch" as Dropped
  state "Empty, no chunks" as Empty
  state "Stranded, stop event never fires" as Stranded
  [*] --> None
  None --> Recording : recorded start
  None --> None : no MediaRecorder or start throws
  Recording --> Flushing : engine stop
  Recording --> Delivered : recorder error mid-take, mic killed
  Flushing --> Delivered : stop event, epoch current
  Flushing --> Dropped : stop event after a newer recording
  Flushing --> Empty : stop event, nothing gathered
  Flushing --> Stranded : no stop event, no timeout
  Delivered --> Delivered : Descartar, engine keeps the blob
  Delivered --> Recording : next recorded start revokes recUrl
  note right of Delivered
    Memory only, per tab, lost on reload.
    The object URL lives until the next recorded start.
  end note
```

**Invariants.**
- A recording reaches only the take that made it. Holds, through the epoch (`js/practice-engine.js:762`) and the
  app's guard, since QA-92 for a take that goes live in a new open: before, the guard compared the open of the wiring,
  threw that take's own recording away and left the last take's player, "Guardada en historial ✓", as its own
  (RT3-TAKE-1); but the epoch drops an older take's recording outright when a newer recorded Start came first, though
  that take's own callback was captured (SM-PRA-04).
- Stop releases the stream once the final chunk is in. Holds only if the stop event comes (SM-PRA-03).
- The recorder ends with the take and not before. Broken: an error ends it mid-take, and its stop handler releases
  the live take's stream (SM-PRA-02).
- Discarding a take lets go of it. Broken: Descartar clears `state.recorder`, a different object, and leaves
  `recBlob` and `recUrl` set until the next recorded Start revokes them (`js/app.js:6274-6277`,
  `js/practice-engine.js:718-722`). See SM-PRA-09.

**Talks to, and the copy it can disagree with.** The rating card's player (P8) and the guided listen-back, which
polls `practice.recUrl` for 3 s (`js/scenes/guided.js:2222-2238`, `:324-342`). The guided panel keeps its own copy
(`recorded`, `noTake`), so a stop event slower than 3 s leaves the panel saying there is no take while the rating
card later shows it. `currentTakeUrl()` still returns a discarded take (`js/scenes/guided.js:336-342`), though the
next take's panel excludes it through `prevUrl` (`:2193`).

### P3. Auto-hold detector

**What it is for.** The engine opens a hold on a voiced frame with pitch (or with energy alone at high sensitivity,
or while Space is held), keeps it through short dropouts, and closes it after a silence; a hold of 2 s or more is
logged (`js/practice-engine.js:9`, `:956-980`, `:1058-1073`). The app then decides whether to keep it: only on an
exercise that shows the hold readout, or on any singing exercise (`js/app.js:5292-5310`).

```mermaid
stateDiagram-v2
  direction LR
  state "NoHold, holdStart null" as NoHold
  state Holding {
    state "Solid" as Solid
    state "Grace, dropout under 900 ms" as Grace
    state "OuterSilence, clock still counting" as Outer
    [*] --> Solid
    Solid --> Grace : voice drops out
    Grace --> Solid : voice back
    Grace --> Outer : no voice past the grace
    Outer --> Solid : voice back
  }
  state "Logged, 2 s or more" as Logged
  state "Discarded, under 2 s" as Discarded
  state "Kept in vt_hold_logs_v1" as Kept
  [*] --> NoHold
  NoHold --> Holding : voiced frame, or Space held
  Holding --> Logged : silence, stop, suspend, stall or hidden
  Holding --> Discarded : the same, under 2 s
  Logged --> Kept : hold readout or singing exercise
  Logged --> NoHold : speech exercise, not kept
  Discarded --> NoHold
  Kept --> NoHold
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Kept stored
  note right of Kept
    engine.holds is per tab and outlives the take.
    vt_hold_logs_v1 is per profile and synced.
  end note
```

**Invariants.**
- A hold is credited through its last voiced sample, never through trailing silence or a hidden minute
  (`js/practice-engine.js:961-966`, `:1188`). Holds.
- The hold list on screen describes this exercise's holds. Broken: `engine.holds` is cleared only at the next Start
  (`js/practice-engine.js:702`), and the pills prefer it over the stored log (`js/app.js:7154-7155`). See SM-PRA-07.

**Talks to, and the copy it can disagree with.** `renderHoldHistory` (`js/app.js:7151-7162`), the `maxHold` field
of the rating form (`:5300-5304`) and the hold value moment at 8 s (`:5306-5309`). The engine's list (at most 40,
`js/practice-engine.js:973`) is per tab and belongs to no profile; the stored log (at most 100,
`js/storage.js:506-510`) is per profile and synced to every device. The two disagree after a speech take, after an
exercise switch and after a profile switch.

### P4. Space sound assist

**What it is for.** A learner who cannot make enough sound for the microphone can hold Space to tell the engine
there is sound. The key starts the assist, and a grace of 550 ms (longer at high sensitivity) after the key comes up
lets a tremor or Filter Keys re-press without losing the count (`js/practice-engine.js:20`, `:200-244`).

```mermaid
stateDiagram-v2
  direction LR
  state "Off" as Off
  state "KeyDown, sound injected" as KeyDown
  state "Grace, 550 ms after keyup" as Grace
  [*] --> Off
  Off --> KeyDown : Space down while live and allowed
  KeyDown --> KeyDown : key repeat refreshes it
  KeyDown --> Grace : Space up
  Grace --> KeyDown : Space down within the grace
  Grace --> Off : grace runs out
  KeyDown --> Off : blur, hidden, stop or take ends
  Grace --> Off : blur, hidden, stop or take ends
  note right of Off
    Memory only, per tab.
    The inventory's force-cleared state is Off.
  end note
```

**Invariants.**
- No assist survives a stopped take. Holds: the engine clears it in `stop()` (`js/practice-engine.js:783-785`), the
  page clears it when the take is not live (`js/app.js:4542-4550`, `:5819-5826`), on blur and on hide
  (`js/app.js:8278-8281`).
- Space never toggles Start or Stop during a take. Holds: the capture-phase handlers claim it (`js/app.js:8248-8277`).

**Talks to, and the copy it can disagree with.** The frame's `manualSound` read by modes and the microphone chip
(`js/app.js:5337-5341`). The page's `state._spaceDown` copies the key state; both are cleared together.

### P5. Take lifecycle on the page

**What it is for.** This is the stage the learner sees: Start, the wait for the microphone, the live take, the ways
it ends (Stop, the step's clock, a lost microphone), the rating card, and the leave question. It decides which
controls are on screen and what a press does. A Start takes a generation number, and a Start whose number was
bumped by Stop, a leave or another exercise never goes live (`js/app.js:5098-5099`, `:5126`, `:4622`).

```mermaid
stateDiagram-v2
  state "Ready, Start shown" as Ready
  state "PrimerShown, mic primer open" as Primer
  state "Starting, Start and Stop hidden" as Starting
  state "Live, Stop shown" as Live
  state "LiveWithoutMic, notice closeable" as LiveNoMic
  state "MicFailed, Retry or Skip only" as MicFailed
  state "Interrupted, stopped by recovery" as Interrupted
  state "StoppedUnrated, rating card open" as Stopped
  state "ClockEnded, mic off, Otra vez" as ClockEnded
  state "Rated, score shown" as Rated
  state "LeavePrompt, a live take runs on" as LeavePrompt
  state "SaveThenLeave, pendingLeave set" as SaveLeave
  [*] --> Ready
  Ready --> Primer : Start, mic not yet primed
  Primer --> Starting : OK, same exercise open
  Primer --> Ready : No or Escape
  Ready --> Starting : Start
  Stopped --> Starting : Start
  ClockEnded --> Starting : Otra vez
  Rated --> Starting : Start, new take
  Starting --> Live : mic ok
  Starting --> LiveNoMic : mic refused, sound or clock runs
  Starting --> MicFailed : no mic, no sound, not paced
  Starting --> Ready : Stop, leave or other exercise
  Starting --> Starting : last take rated and saved, the take goes live in a new open, its recording with it, and the card says the rating stayed saved
  Live --> Stopped : Detener
  Live --> ClockEnded : step timer reaches 0
  Live --> Interrupted : mic ended, muted or stalled
  MicFailed --> Starting : Retry
  Interrupted --> Starting : Retry
  LiveNoMic --> Starting : Retry
  Stopped --> Rated : rating, 15 s or more
  ClockEnded --> Rated : rating, 15 s or more
  Live --> Rated : rating stops the take first
  Live --> LeavePrompt : Back or another exercise
  Stopped --> LeavePrompt : Back or another exercise
  LeavePrompt --> Live : stay, take was live
  LeavePrompt --> Stopped : stay, take was stopped
  LeavePrompt --> SaveLeave : Puntuar ahora
  LeavePrompt --> Ready : Salir sin puntuar, practice kept
  SaveLeave --> Ready : rated save, leaves after 400 ms unless a take started meanwhile
  SaveLeave --> Starting : Start again, the way out dropped as Seguir practicando drops it
  note right of LiveNoMic
    Memory and DOM only, per tab.
    LiveWithoutMic ends as Live does.
    The primer flag vt_mic_primed_v1 is per browser.
  end note
```

**Invariants.**
- `practiceLive` and `practiceStarting` are never both true. Holds: going live clears starting
  (`js/app.js:4523-4524`).
- A Start whose generation was bumped never goes live, and leaves no microphone or piano on
  (`js/app.js:5525-5536`). Holds.
- A rated save needs at least 15 s of practice in this open (`js/app.js:5889`, `:5913-5922`). Holds.
- A take never goes live in a saved open: a Start that goes live after a rating given while it waited starts a new
  open first, and moves the take's recording to it (`goLive`, `take.open`, `js/app.js:5826-5837`). Holds since QA-89;
  the recording since QA-92.
- The rating card describes the take as it stands: it is drawn whenever `practiceLive` or `practiceStarting` changes
  (`setPracticeUI`, `js/app.js:4705-4725`). While a take is live, or its Start waits in an open with nothing stopped
  yet, it shows no time and says to rate when the take ends (`rateNote`, `js/app.js:6388-6393`); a Start waiting in an
  open with a stopped take leaves the card that take's: its time, its words, its "¡Listo!" and the way to save it
  ("Un toque guarda la toma." from 15 s). After any stop it shows the open's time, the take's words and the way to save
  it. When a take goes live, the last take's numbers and the step's "¡Listo! Se acabó el tiempo" go
  (`clearTakeSummary`, `js/app.js:6327-6333`). Holds since QA-92 (before it, "Primero pulsa Empezar" stood beside
  Detener and under the step's "¡Listo!", and the "¡Listo!" stood over the next take).
- The length "30 s más" asked for lives as long as the Start that asked: stopped on its way (Pausar, Detener, a
  leave, Puntuar ahora, the browser cutting the microphone), it is dropped (`invalidateStart`, `js/app.js:6054-6058`);
  refused by the microphone, the Start ends on the notice without a stop and Reintentar runs it. Holds since QA-89.
- `pendingLeave` describes the take the leave question was asked about. Holds since QA-96: a Start clears it
  (`startPractice`, `js/app.js:5395`), as a rated save, "Salir sin puntuar" and opening another exercise do
  (`js/app.js:7205-7206`, `:6544-6547`, `:3359`), and a way out a rating already took is not taken over a take started
  in its 400 ms (`followRatedTake`, `js/app.js:7146-7178`). Before, a later, unrelated rating navigated away
  (SM-PRA-06), and a Start that waited through the rating went live behind Inicio in a new open and was credited to the
  day and Historial (RT4-TAKE-1).
- The page is ready only when the engine is idle. Broken if anything throws after the microphone opened: the catch
  resets the page and leaves the engine running (`js/app.js:5136-5141`). See SM-PRA-11.

**Talks to, and the copy it can disagree with.** The engine (P1), the piano (M8), the mode driver (M1),
`VTStorage.saveExerciseResult`, `VTDays.record`, the daily loop and analytics (`js/app.js:6710-6775`), the wake lock
through `body.practice-live` (`js/app.js:4538`, P12), and the ad gate, which reads `practiceLive` and
`practiceStarting`. Everything is per tab and in memory, so a reload loses the rating card; the take survives only as
the automatic entry if it reached the credit threshold (P6). Two tabs on the same exercise each keep their own
`sessionPractice.entryId` and each write their own history entry; if both are live, both microphones run and the
day is credited twice. A profile switched in another tab moves this tab's next take into that profile (SM-SYN-11 in
[accounts-and-sync.md](accounts-and-sync.md)).

### P6. Take clock and automatic record

**What it is for.** `state.sessionPractice` counts the live seconds of one open of an exercise
(`js/app.js:2848-2861`). It decides whether the open is practice worth keeping (`practiceCreditSec`, `:3089-3092`: a
third of the length this open was asked for, between 15 and 45 s; that length is the step's, or the 30 s of "30 s más"
begun after a rating, until their clock runs out and Empezar fills the step's), writes or updates one unrated history
entry for it at every way out (`recordPracticeIfDue`, `:2947-2989`), and gives the rating card its time (`takeTimes`,
`:5943-5948`). Since PR #59 (QA-77) it pauses while the page is hidden (`:8524-8557`).

```mermaid
stateDiagram-v2
  direction LR
  state "NotStarted" as NotStarted
  state "Counting, liveSince set" as Counting
  state "HiddenPaused, hiddenSince set" as HiddenPaused
  state "Paused, accumulatedMs kept" as Paused
  state "Saved, rated entry" as Saved
  [*] --> NotStarted
  NotStarted --> Counting : take goes live
  Paused --> Counting : take goes live again
  Counting --> Paused : take stops, clock flushed
  Counting --> HiddenPaused : page hidden, recorded then paused
  HiddenPaused --> Counting : shown, take still live
  HiddenPaused --> Paused : take ended while hidden, then shown
  Counting --> Counting : credit due, entry written or updated
  Paused --> Paused : credit due, entry written or updated
  Counting --> Saved : rated save stops the take
  Paused --> Saved : rated save
  Saved --> NotStarted : next Start, or a Start already waiting when the rating was given, as it goes live
  Paused --> NotStarted : other exercise or leave
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Saved stored
  note right of Paused
    The clock is per tab.
    The automatic entry is a flag beside these states,
    entryId and creditedSec, kept in vt_progress_v1
    and vt_days_v1 per profile.
  end note
```

**Invariants.**
- One history entry per open, and each second credited to the day once (`js/app.js:2953`, `:2968-2972`,
  `:6718-6737`). Holds.
- Credited time is time the learner could have practised. Held since PR #59 for the take's clock: hidden time is flushed
  out on hide and resumed from the return (`js/app.js:8542-8557`), and the card's time subtracts it (`:5946`). Before
  it, the clock ran from Start to Stop (SM-PRA-01). The rate ladder's own minutes read the same clock since 2026-11-27
  (SM-MOD-07).

**Talks to, and the copy it can disagree with.** The rating card (`#rate-time` through `takeTimes`), the leave
question (`js/app.js:3004-3014`), `VTMetrics.compute` for a time metric left blank (`js/metrics.js:67-76`), History,
the day ledger and Tu camino. It can disagree with the step timer (P7), which keeps wall time by design, and with a
mode that measures its own minutes (M3).

### P7. Step timer

**What it is for.** A timed exercise or guided step has a countdown anchored to the wall clock, ticking every 100 ms
(`js/app.js:6974-6983`). It decides when the step is over: at 0 it records the practice, stops the take and shows the
step's done card or the exercise's end (`:6985-7002`).

```mermaid
stateDiagram-v2
  direction LR
  state "Full, remaining is the total" as Full
  state "Running, endAt on the wall clock" as Running
  state "Paused, remaining kept" as Paused
  state "Done, remaining 0" as Done
  [*] --> Full
  Full --> Running : take goes live, timed exercise
  Paused --> Running : take goes live again
  Running --> Paused : take stops
  Running --> Done : tick finds 0, also late after hidden
  Done --> Running : 30 s more, 30 s, after a rating a take of its own measured against 30 s
  Done --> Running : Empezar fills the step's total again, the open measured against it
  Done --> Running : Otra vez restarts from the total
  Running --> Full : leave or open an exercise
  Paused --> Full : leave or open an exercise
  Done --> Full : leave or open an exercise
  note right of Running
    Memory only, per tab.
    Runs on through a hidden page.
  end note
```

**Invariants.**
- The clock runs whether or not the microphone started (VG-40; `js/app.js:5562-5566`). Holds.
- A step ends when its time is up even if the learner was away. Holds by choice (QA-77's trade-off): the microphone
  then closes instead of staying open with nobody there. It is why a guided step can end with its guide part-way
  (SM-MOD-06).
- The card's "de X" is the step's total, except in an open begun by "30 s más" after a rating, where it is those 30 s
  ("0:30 de 0:30 ✓") until their clock runs out and Empezar fills the step's total again: every refill of the clock to
  the step's total ends the open's own length (`refillStepClock`, `js/app.js:7519-7522`), and the one other writer of a
  whole clock, a language switch's rebuild (`renderExercise`), puts the open's own length back on its clock
  (`keepOpenLength`, `js/app.js:3643-3646`, called by `renderExerciseAfresh`): the 30 s that read before the switch read
  after it. Without a rating, "30 s más" is 30 more seconds of the same take, measured against the step's total ("2:00
  de 1:30 ✓"). Holds since QA-89; the switch since QA-96 (before it, "0:45 de 0:30 ✓" with 0:44 on the clock,
  RT4-TAKE-2).

**Talks to, and the copy it can disagree with.** The take clock (P6) and `takeTimes`, which now subtracts the hidden
span from the timer's run (`js/app.js:5946`). The scene clocks of the guided drills and the breath pacer (M4, M10)
move at most 1 s or 0.25 s per frame, so after a hidden stretch they lag this timer.

### P8. Take player and saved recordings

**What it is for.** After a recorded take, the rating card shows the take's audio with "Guardar toma" and
"Descartar" (`js/app.js:5656-5691`). It decides whether the take is kept on this device: Save writes one IndexedDB
row with a random id and the active profile (`js/storage.js:564-586`).

```mermaid
stateDiagram-v2
  direction LR
  state "None, area empty" as None
  state "Shown, player and two buttons" as Shown
  state "Saving, button still enabled" as Saving
  state "Saved row in vt_recordings_db" as Saved
  state "Discarded, area emptied" as Discarded
  [*] --> None
  None --> Shown : recording ready for the open its take went live in
  Shown --> Shown : next recording replaces it, said under it while a take that records is under way
  Shown --> Saving : Guardar toma
  Saving --> Saving : second tap, second row
  Saving --> Saved : transaction complete
  Saving --> Shown : write failed, toast
  Shown --> Discarded : Descartar
  Shown --> None : exercise render
  Saved --> None : exercise render
  Discarded --> None : exercise render
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Saved stored
  note right of Saved
    The row is per device and per profile.
    It is never synced.
  end note
```

**Invariants.**
- One saved row per take. Broken by a double tap: the button is disabled only after the write settles
  (`js/app.js:6257-6267`), and every call draws a new id (`js/storage.js:566`). See SM-PRA-05.
- A recording arriving opens the rating card (`js/app.js:6278`), which is right after a Stop and wrong mid-take
  (SM-PRA-02).
- While a take that records is live, or its Start that will record waits on the microphone, a recording on the card not
  yet in Historial says under it that the take will replace it and names its Save, which it describes
  (`paintTakeKeepNote`, `js/app.js:6404-6413`). It goes when the recording is saved, the take stops or the Start ends.
  Holds since QA-96 (before, only the toast of a player stopped mid-take said it, and a hold's toast replaced it,
  UX4-1).

**Talks to, and the copy it can disagree with.** Historial's recordings list (`js/storage.js:675-719`) and the guided
scene's Save, which clicks `#btn-save-rec`. A row with no `profileId`, written before profiles, is read as the main
profile's (`js/storage.js:795`). Other devices never see a recording, so the account and this device disagree about
what a take left behind; that is by design ("stay on this device"). Two tabs write distinct rows.

### P9. Legacy recorder

**What it is for.** `VTRecorder` is an older recorder that borrowed the practice stream (`js/recorder.js`). Its
buttons are hidden inside a hidden block (`index.html:852-854`), so no learner can start it; the app still calls its
`clear()` on every way out of an exercise and on Descartar (`js/app.js:3092`, `:3102`, `:3189`, `:6275`, `:8010`,
`:8039`).

```mermaid
stateDiagram-v2
  direction LR
  state "Idle" as Idle
  state "Starting" as Starting
  state "Recording, borrowed stream" as Recording
  state "Stopping, promise pending" as Stopping
  state "Stopped, blob ready" as Stopped
  state "Cleared, generation bumped" as Cleared
  [*] --> Idle
  Idle --> Starting : hidden button, no user path
  Starting --> Recording : recorder started
  Recording --> Stopping : stop
  Stopping --> Stopped : stop event
  Recording --> Stopped : practice Stop ends its tracks
  Idle --> Cleared : clear on every exit and Descartar
  Stopped --> Cleared : clear
  Cleared --> Idle
  note right of Idle
    Memory only, per tab.
    Reachable only from tests.
  end note
```

**Invariants.** Unreachable from the interface (`index.html:852-854`, `js/app.js:8376-8377`). It is kept alive only
by its `clear()` calls (`js/recorder.js:176-195`) and by tests.

**Talks to, and the copy it can disagree with.** The engine's stream, which it borrows (`js/app.js:7165-7182`). It is
the object Descartar clears instead of the engine's recording (SM-PRA-09).

### P10. Audio interruption recovery

**What it is for.** It watches the engine's status and the piano's context, and decides two things: that a take
whose input was lost ends instead of scoring a stale pitch (`js/audio-recovery.js:148-164`), and when to show the
"sound paused" banner with its resume button (`:138-146`, `:166-175`, `:228-239`). On a frozen render clock it marks
the piano for a fresh context, built inside the next Start tap (`:153-157`, `:182-196`).

```mermaid
stateDiagram-v2
  direction LR
  state "SoundOk, banner hidden" as SoundOk
  state "SoundSuspect, 1.2 s timer" as Suspect
  state "SoundBlocked, banner shown" as Blocked
  state "SessionInterrupted, iOS audioSession" as Session
  state "NeedsFreshContext, take ended" as Fresh
  [*] --> SoundOk
  SoundOk --> Suspect : piano context not running while live
  Suspect --> Blocked : still not running after 1.2 s
  Suspect --> SoundOk : running again
  Blocked --> SoundOk : running, Start, Stop or resume button
  SoundOk --> Session : audioSession interrupted
  Session --> Blocked : still interrupted after 1.2 s
  Session --> SoundOk : active and context running
  SoundOk --> SoundOk : mic-ended or mic-muted, take ended
  SoundOk --> Fresh : input-interrupted on a frozen clock
  Fresh --> SoundOk : next Start, Retry or primer OK
  note right of SoundOk
    Memory and DOM only, per tab.
    Rechecked on visibilitychange and pageshow.
  end note
```

**Invariants.**
- Never both notices at once: the sound banner needs `#mic-blocked` hidden (`js/audio-recovery.js:140`). Holds.
- A stale pitch is never scored: an interrupted take is ended, not resumed (`js/audio-recovery.js:158-163`). Holds.

**Talks to, and the copy it can disagree with.** It wraps `engine.onStatus` and `VTPiano.onStateChange`
(`js/audio-recovery.js:147-148`, `:165-166`) and calls the app's `stopPractice` and `showMicBlocked`. Timers are
delayed while an iOS page is hidden, so the banner can lag the context's real state until the page is shown.

### P11. Shared audio context

**What it is for.** One AudioContext serves the piano and the microphone analysis, because a second context made
after an iOS permission prompt often stays suspended (`js/practice-engine.js:474-486`). The piano creates, unlocks
and resumes it (`js/piano.js:524-555`, `:582-592`, `:652-673`, `:871-879`) and retires it when WebKit freezes its
clock (`:558-575`).

```mermaid
stateDiagram-v2
  direction LR
  state "None" as None
  state "Suspended" as Suspended
  state "Running" as Running
  state "Interrupted, WebKit" as Interrupted
  state "RunningButFrozen, WebKit bug" as Frozen
  state "Closed, retired" as Closed
  [*] --> None
  None --> Suspended : ensure or the engine creates it
  None --> Running : created inside a gesture
  Suspended --> Running : gesture unlock or resume, 8 s cap
  Interrupted --> Running : resume
  Running --> Suspended : OS, hidden iOS tab or permission sheet
  Running --> Interrupted : call or other app on iOS
  Running --> Frozen : clock stops while state says running
  Frozen --> Closed : Start tap with _needsFreshContext, rebuildStalledContext
  Closed --> Running : fresh context in the same tap
  note right of Running
    Per tab, window.VTSharedAudioCtx and VTPiano.ctx.
    Resumed on visibility, focus, pageshow, pointerdown.
  end note
```

**Invariants.**
- One context for piano and analysis (`js/practice-engine.js:477-480`). Holds.
- The engine never closes it; only the piano retires a frozen one, inside a gesture (`js/practice-engine.js:828-831`,
  `js/piano.js:558-575`). Holds.

**Talks to, and the copy it can disagree with.** The engine's context watch (`js/practice-engine.js:558-592`) and
audio recovery. `RunningButFrozen` is the one state that contradicts itself: `ctx.state` says running while
`currentTime` stands still. The engine's clock watch catches it (`js/practice-engine.js:874-900`).

### P12. Screen wake lock

**What it is for.** It asks the browser to keep the screen on while a take is live and the page is visible, watching
`body.practice-live` (`js/wake-lock.js:45-47`, `:94-99`).

```mermaid
stateDiagram-v2
  direction LR
  state "None" as None
  state "Asking" as Asking
  state "Held" as Held
  state "Refused, this stretch" as Refused
  [*] --> None
  None --> Asking : take live and page visible
  Asking --> Held : granted and still wanted
  Asking --> None : granted after Stop, dropped
  Asking --> Refused : refused
  Held --> None : take ends or page hidden
  Refused --> None : take ends or page hidden
  Held --> None : browser releases it
  note right of Asking
    Memory only, per tab.
    The flags are not tied to the stretch that asked.
  end note
```

**Invariants.**
- Held only while live and visible (`js/wake-lock.js:67-71`, `:84-91`). Holds.
- A refusal applies to the stretch that asked. Broken: Start, Stop and Start again inside the browser's answer time
  skips the second request because `asking` is still true, and the first refusal then sets `refused` for the new
  stretch (`js/wake-lock.js:58-66`). See SM-PRA-10.

**Talks to, and the copy it can disagree with.** The body class set by the page (`js/app.js:4538`). It is asked again
on return to a take that is still live.

### P13. Pitch picture run

**What it is for.** The pitch highway draws the live voice against the target and feeds the pitch game. During a
take it runs on the engine's frames and scores the engine's `scoringPitch()`, not the label it keeps on screen
through a grace (`js/pitch-visualizer.js:1267-1302`, `js/app.js:5377-5392`).

```mermaid
stateDiagram-v2
  direction LR
  state "Idle, idle picture" as Idle
  state "ExternalRunning, engine frames" as External
  state "Stopped, frozen picture" as Stopped
  state "StandaloneRunning, own mic, no caller" as Standalone
  [*] --> Idle
  Idle --> External : take prepares the pitch picture
  Stopped --> External : next take
  External --> External : engine frame, scoringPitch
  External --> Stopped : take halted
  Idle --> Standalone : start, never called
  note right of External
    Memory only, per tab.
  end note
```

**Invariants.** No second microphone stream while the engine runs: the standalone `start()`
(`js/pitch-visualizer.js:1304`) has no caller in the app. Holds.

**Talks to, and the copy it can disagree with.** The engine, the pitch game (M7) and the range adapter (M6), fed in
the same frame (`js/app.js:5359-5374`). `haltTake` stops it (`js/app.js:5831-5835`).

### P14. Unaided pitch check

**What it is for.** The Chequeo de afinación: 10 single pitches and 6 four-note patterns sung with nothing on screen
that shows pitch, and the checks it keeps (`js/pitch-check-ui.js`, `js/pitch-check.js`, docs/74). The dialog runs in
the exercise runtime; the first load carries the record and `js/pitch-check-entry.js`, which writes Historial's line
and opens the dialog from any `data-pitch-check-open` button, through the app's one wait for the runtime
(`whenRuntime` in `js/app.js`) when it has not arrived.
The run is tab memory (`st.phase`, `js/pitch-check-ui.js:45-53`); a finished check is a record in `vt_pitch_checks_v1`, per profile
and synced as `pitchChecks` (`js/storage.js:24`, `:245`, `:545-551`; `js/sync.js:777`, `:1174`). Checked on
2026-12-14 against branch `claude/project-thread-ujyu0f` (main eb55f1a, #108's head b1bbf671 and score integrity
e9ea0c7 merged); every line number here is that branch's.

```mermaid
stateDiagram-v2
  state "Closed" as CheckClosed
  state "Waiting for the runtime, button busy" as CheckFetching
  state "Intro" as CheckIntro
  state "Starting, microphone asked" as CheckStarting
  state "Warm-up, a comfortable uu" as CheckWarm
  state "Block card, Continuar" as CheckBlock
  state "Listen, the stimulus plays" as CheckListen
  state "Answer, the window is open" as CheckAnswer
  state "Between trials" as CheckBetween
  state "Paused, tab hidden" as CheckPaused
  state "Done, the result saved" as CheckDone
  state "Error, nothing saved" as CheckError
  [*] --> CheckClosed
  CheckClosed --> CheckIntro : a data-pitch-check-open button, the runtime has run
  CheckClosed --> CheckFetching : a tap before the runtime has arrived
  CheckFetching --> CheckIntro : the runtime ran, no later open asked for
  CheckFetching --> CheckClosed : a later open, or another page, cancels the wait
  CheckFetching --> CheckClosed : the fetch failed, or the runtime came without the dialog (a toast says so)
  CheckIntro --> CheckStarting : Start
  CheckStarting --> CheckWarm : microphone on
  CheckStarting --> CheckError : microphone refused or busy
  CheckWarm --> CheckBlock : 1.5 s sung and a short quiet, or 7 s
  CheckBlock --> CheckListen : Continuar
  CheckListen --> CheckAnswer : the stimulus ended, plus the gap
  CheckListen --> CheckError : the sound could not play
  CheckAnswer --> CheckBetween : sung then quiet, or the time-out
  CheckBetween --> CheckListen : next trial of the same kind
  CheckBetween --> CheckBlock : next trial of another kind
  CheckBetween --> CheckDone : the last trial
  CheckWarm --> CheckPaused : tab hidden
  CheckListen --> CheckPaused : tab hidden
  CheckAnswer --> CheckPaused : tab hidden
  CheckBetween --> CheckPaused : tab hidden
  CheckPaused --> CheckWarm : Resume in the warm-up
  CheckPaused --> CheckListen : Resume, the trial again
  CheckError --> CheckIntro : Try again
  CheckDone --> CheckClosed : Done
  note right of CheckAnswer
    Memory only, per tab (st.phase).
    Close or Escape from any state goes to Closed
    and keeps nothing; only Done saves.
  end note
```

```mermaid
stateDiagram-v2
  direction LR
  state "No check kept" as ChecksNone
  state "One to twelve checks, the baseline among them" as ChecksSome
  [*] --> ChecksNone
  ChecksNone --> ChecksSome : a check reaches Done
  ChecksSome --> ChecksSome : another check; past 12 the oldest after the baseline goes
  ChecksSome --> ChecksSome : a sync, both devices' checks by id
  ChecksSome --> ChecksNone : profile deleted, or a handover puts practice aside
  note right of ChecksSome
    Per profile, synced as pitchChecks.
    A check with under 60 % of its notes measured
    is kept with no outcome, never a number.
  end note
```

**Invariants.**
- Only `finish` saves, through `save`, which keeps the record `makeRecord` wrote and trims with `tidy` (at most 12,
  the oldest check with an outcome kept as the baseline; `js/pitch-check-ui.js:321-334`,
  `js/pitch-check.js:670-694`). `close`, from any state, keeps nothing and gives the microphone back
  (`js/pitch-check-ui.js:663-673`); `fail` saves nothing (`:336-341`). Holds (`tests/pitch-check.spec.js`, "closing
  the check before the end keeps nothing", "a refused microphone").
- Nothing on screen shows pitch, cents, a direction or a note name while the check runs (Warm-up to Between): a
  frame-by-frame watch fails on any such text or a canvas (`tests/pitch-check.spec.js`, mutant PU1).
- `pause` on `visibilitychange` to hidden stops the sound and drops the trial's readings; `resume` runs the trial
  again from its stimulus (`js/pitch-check-ui.js:609-633`, `:676-678`). A hidden tab never scores an answer.
- Try again after an error returns the run to Intro, the screen and `st.phase` together (`js/pitch-check-ui.js:569-572`, mutant PU16).
- Each note is measured from its own readings, never the target (`measureNote`, `js/pitch-check.js:215`); a note
  with no reading is kept as "no medido" with its reason, never as a miss.
- A tap before the runtime has arrived marks its button busy and opens the check once the runtime has run, through
  the app's one wait (`open` in `js/pitch-check-entry.js` hands `show` to `whenRuntime` in `js/app.js`, the wait the
  exercise, the voice-type finder and the report form share): the last open asked for wins, another page cancels it,
  and a failed or stale fetch says so in the check's words, as does a runtime without the dialog (`show`); the busy
  mark goes when the wait ends (mutants PU17 to PU20). Without it the check's buttons were dead until the runtime
  came, and for a Save-Data visitor until an exercise opened.
- `outcome` and `advice` are the only learning numbers in the app (`js/pitch-check.js:701`, `:736`): the Historial
  card (`paint` in `js/pitch-check-entry.js`, in the first load), the score card's line (`scoreLine`, read by `pitchCheckLine` in `js/app.js:7421`) and the Pro
  tip (`checkFocus`, `js/value-pulse.js:443`) read them; `paintPitchCheckEntry` (`js/app.js:9844`) draws the card on
  each progress redraw.

**Talks to, and the copy it can disagree with.** The practice engine's microphone (P1) and the piano (M8), which
the check uses the way a take does and gives back on every exit. `getPitchChecks` and `setPitchChecks` read and
write the active profile's key; `deleteProfile` removes it, and `clearProfileData`, which a sync handover uses to put
practice aside, clears it with the practice, so another account's checks never stay on this device. The account's
copy is merged by id (`normalizeCheck`, `mergeChecks`, `js/sync.js:739-758`) and trimmed the same way, so two devices
that each kept 12 agree on one list.

### P15. Voice use and the rest note

**What it is for.** It adds up the time the engine hears a voice (a frame that is `sounding` with a `rawFreq`, at
most 100 ms a frame) per local day and per stretch, and tells the learner once a stretch holds 15 voiced minutes
(`js/voice-use.js`). The engine reports every frame through `frame` and calls `flush` when a take stops
(`js/practice-engine.js`); `paintRestNote` keeps the words on the take's card (`js/app.js`, `#rate-rest`), listening
for `vt:voice-rest`. Evidence and trade-offs: [docs/78-TOP-LAB-REVIEW.md](../78-TOP-LAB-REVIEW.md) §3.

```mermaid
stateDiagram-v2
  direction LR
  state "Counting, under 15 voiced minutes" as Counting
  state "Waiting for a pause" as Pending
  state "Told, this stretch" as Told
  [*] --> Counting
  Counting --> Counting : voiced frame
  Counting --> Pending : stretch reaches 15 voiced minutes
  Pending --> Told : 1.5 s without voice, or Stop
  Told --> Told : voiced frame
  Told --> Counting : 5 minutes without voice
  Counting --> Counting : 5 minutes without voice, stretch restarts
  note right of Told
    vt_voice_use_v1 per profile, never synced.
    Waiting lives in tab memory only.
  end note
```

**Invariants.**
- A moment is counted once, however many times it is reported (`addVoiced` adds only time past `coveredUntil`).
  Holds; `tests/node/voice-use.test.mjs`.
- The note never lands mid-phrase: it waits for 1.5 s without voice, or for Stop. Holds.
- One profile's stretch is not another's: the bag is read again when the active profile changes. Holds.
- Waiting is not kept: a reload between the threshold and the pause tells the learner at the next voiced frame
  past the threshold, since `nudged` is still false in the stored bag.

**Talks to, and the copy it can disagree with.** The Stop toast (P5) replaces the note's toast when both come at
Stop, which is why the card keeps the words. The day ledger (R2) counts practice days, not voice; the two are not
compared.

## Mode machines

### M1. A mode under the take

**What it is for.** Each exercise has a mode (a panel and its own measurements) that the app mounts when the
exercise is drawn, mounts afresh and starts on every Empezar, feeds frames while live, and asks for its result
(patches for the rating form and a summary line) when the take ends. This machine is P5 seen from the mode's side.
The fresh instance is started before the microphone answers (`js/app.js:5118`, `:5263-5277`). Since PR #59 (QA-78) the
mode is asked for its result only when a take was live or starting (`js/app.js:5771`, `:5780`).

```mermaid
stateDiagram-v2
  direction LR
  state "NoMode" as NoMode
  state "Preview, mounted, never started" as Preview
  state "Starting, fresh instance started" as Starting
  state "Live, frames flow" as Live
  state "StoppedReview, result taken once" as Review
  state "StartRefused, mode left started" as Refused
  state "Abandoned, result taken, late answer dropped" as Abandoned
  [*] --> NoMode
  NoMode --> Preview : exercise drawn
  Review --> Preview : exercise drawn again
  Preview --> Starting : Empezar, started before the mic
  Review --> Starting : Empezar, old instance unmounted
  Refused --> Starting : Empezar
  Starting --> Live : mic and sound answered
  Starting --> Starting : language switch, relabel deferred
  Live --> Live : language switch, relabel deferred
  Starting --> Refused : no mic, no sound, not paced
  Starting --> Abandoned : Stop or leave while starting
  Abandoned --> Starting : Empezar
  Abandoned --> Preview : exercise drawn
  Live --> Review : Detener, timer, leave, Pausar or Next
  Preview --> Preview : a stop with no take, result not asked
  Review --> Review : a stop with no take, result not asked
  Preview --> NoMode : view left
  Review --> NoMode : view left
  note right of Refused
    Memory only, per tab.
    No later stop asks this instance for a result.
  end note
```

**Invariants.**
- Exactly one result per take. Holds since PR #59: `stopPractice` takes the mode's result only when `hadTake`
  (`js/app.js:5771`, `:5780`) and writes the summary only then (`:5788`). Before it, every way out asked again
  (SM-MOD-01).
- A mode's patches describe the take, not the time the page stayed open. Holds for a second stop since PR #59, and for
  hidden time inside the take on the rate ladder since 2026-11-27 (SM-MOD-07).
- After a refused Start, the panel reads in the page's language. Broken: the deferred relabel runs only inside
  `takeModeResult` (`js/app.js:5804-5811`), and the refused branch never calls it (`:5542-5546`). See SM-MOD-09.
- Only one instance owns the highway overlay at a time. Holds: every Start gets a fresh object
  (`js/practice-modes.js:11927-11940`) and unmount releases what it drew (`:284-297`).

**Talks to, and the copy it can disagree with.** The engine's frames, the piano, the pitch picture, the range
adapter, the pitch game, the rating form (`applyMetricPatches`, `js/app.js:686-701`) and `VTI18n`. Memory only:
nothing of a live take survives a reload. The rating form is the other copy of the mode's result, and it keeps the
larger of two numbers (`js/app.js:697-698`), so any extra or inflated patch sticks.

### M2. Mode instance

**What it is for.** `baseMode` wraps each mode's spec in one lifecycle: mount draws the panel and stamps
`startedAt` with the mount time, `onStart` resets the mode's own counters, `onFrame` measures, `onStop` returns the
patches and summary and turns the panel into its review, and `unmount` releases what the mode holds outside its
panel (`js/practice-modes.js:251-307`).

```mermaid
stateDiagram-v2
  direction LR
  state "Template, Modes entry" as Template
  state "Mounted, startedAt is mount time" as Mounted
  state "Started, counters reset" as Started
  state "Framing" as Framing
  state "Reviewed, is-replay" as Reviewed
  state "Unmounted, viz destroyed" as Unmounted
  [*] --> Template
  Template --> Mounted : Registry get, then mount
  Mounted --> Started : onStart
  Started --> Framing : onFrame
  Framing --> Framing : onFrame
  Framing --> Reviewed : onStop
  Started --> Reviewed : onStop, no frame yet
  Mounted --> Reviewed : onStop, never started
  Reviewed --> Reviewed : onStop again
  Mounted --> Unmounted : unmount
  Started --> Unmounted : unmount
  Framing --> Unmounted : unmount
  Reviewed --> Unmounted : unmount
  Unmounted --> [*]
  note right of Reviewed
    Instance memory.
    onStop has no guard of its own.
  end note
```

**Invariants.**
- `onStop` gives the same answer however often it is asked. Not true for the rate ladder, which measures wall time
  when asked (`js/practice-modes.js:636`); since PR #59 the driver asks once, so this matters only through the window
  described under "Useless or contradictory states".
- Unmount releases every timer the mode started. Holds for the canvas surface (M11) and for `placementAB`'s playback
  (`js/practice-modes.js:10841-10843`); not for the guided panel's retry timer (SM-MOD-13).

**Talks to, and the copy it can disagree with.** `js/exercise-viz.js` surfaces, the scene painters, the pitch
picture through `VTGetPitchViz`, the piano, and `VTSetPracticeTarget` (`js/app.js:419-426`). Modes persist nothing
themselves; their numbers reach storage only through the rating form and the hold log.

### M3. Rate ladder

**What it is for.** v1 diction reads one page at four rising rates. The mode times each rung from frames (wall time,
at most 0.25 s a frame, `js/practice-modes.js:570`, `:577-582`), measures the reader's pace against the first rung,
and on Stop reports the minutes read as the `duration` patch (`:622-650`).

```mermaid
stateDiagram-v2
  direction LR
  state "Preview, rung 0, Next rung enabled" as Preview
  state Rungs {
    state "Rung 0, the base" as R0
    state "Rung 1" as R1
    state "Rung 2" as R2
    state "Rung 3" as R3
    [*] --> R0
    R0 --> R1 : time up or Next rung
    R1 --> R2 : time up or Next rung
    R2 --> R3 : time up or Next rung
  }
  state "FreeMix, ladder done" as FreeMix
  state "Review, minutes from the practice clock" as Review
  [*] --> Preview
  Preview --> Preview : Next rung with no take
  Preview --> Rungs : onStart, wallStart set
  Rungs --> FreeMix : last rung ends
  Rungs --> Review : onStop
  FreeMix --> Review : onStop
  Preview --> Review : onStop, never started
  Review --> Review : onStop again, measured again
  note right of Review
    Instance memory.
    The minutes are ctx.practicedSec, hidden time left out.
  end note
```

**Invariants.**
- The `duration` patch is the take's length. Broken twice before PR #59 (a second `onStop`, a preview `onStop`); both
  are closed by the driver's guard (SM-MOD-01). Holds for time spent with the page hidden since 2026-11-27: `onStop`
  reads the app's practice clock, `ctx.practicedSec` (`js/practice-modes.js:636`). See SM-MOD-07.
- "Siguiente peldaño" acts only during a take. Broken: `_resetLadder` enables it at render (`:483-484`). See SM-MOD-11.

**Talks to, and the copy it can disagree with.** `VTFeatures.Vad`, `VTViz.speechTiming.RateTrack` and the toasts.
Its minutes disagree with the take clock (P6) whenever the page was hidden during the take.

### M4. Guided drill and listen-back

**What it is for.** The guided voice drills (v5, v21 to v24) walk a list of steps on a clock fed by frames (wall time,
at most 1 s a frame, `js/scenes/guided.js:91-100`, `:153-166`), mark where each step starts in the recording
(`:167-170`), and after Stop offer the take back step by step through a chapter player (`:201-320`, `:2209-2238`).

```mermaid
stateDiagram-v2
  direction LR
  state "Idle, Next step disabled" as Idle
  state "LiveStep i" as LiveStep
  state "Done, waiting for Stop" as Done
  state Review {
    state "Attaching, 30 tries of 100 ms" as Attaching
    state "AttachedPaused" as AttachedPaused
    state "Playing, rAF loop" as Playing
    state "NoTake" as NoTake
    [*] --> Attaching
    Attaching --> AttachedPaused : take url found
    Attaching --> NoTake : tries run out
    AttachedPaused --> Playing : play or tap a chapter
    Playing --> AttachedPaused : pause
  }
  state "Destroyed" as Destroyed
  [*] --> Idle
  Idle --> LiveStep : start
  LiveStep --> LiveStep : step time reached or Next step
  LiveStep --> Done : last step ends
  LiveStep --> Review : stop, take recorded
  Done --> Review : stop, take recorded
  Idle --> Destroyed : unmount
  LiveStep --> Destroyed : unmount
  Review --> Destroyed : unmount, retry timer runs on
  note right of Review
    Instance memory, per tab.
    Reads practice.recUrl and the card's audio src.
  end note
```

**Invariants.**
- A step's chapter maps to the recording through its own start mark (`js/scenes/guided.js:167-170`). Holds.
- No timer outlives the panel. Broken: `destroy()` leaves `player` and `review` set, so pending `_attach` retries go
  on and can attach a revoked URL to a destroyed player (`js/scenes/guided.js:2187-2190`, `:2222-2238`). See
  SM-MOD-13.
- Next step does nothing before Start: it is disabled until then (`js/scenes/guided.js:2306-2308`). Holds.

**Talks to, and the copy it can disagree with.** The engine's `recUrl`, `#btn-save-rec` and `VTFeatures.Vad`. With
the page hidden, the step clock moves at most 1 s on the next frame while the step timer keeps wall time (P7), so the
two disagree after any interruption (SM-MOD-06).

### M5. Take ribbon clock

**What it is for.** v7 record and review (and `recordOnly` without phases) records a long talk and, after Stop, offers
it back minute by minute. The ribbon keeps its own time `t` from the frames' capped `dtMs`, reads the recording's time
`rec` from the engine, and keeps one offset between them (`js/scenes/guided.js:2872-2903`).

```mermaid
stateDiagram-v2
  direction LR
  state "Idle" as Idle
  state "Recording, t adds capped frame time" as Recording
  state "Review, minute chapters plus one offset" as Review
  [*] --> Idle
  Idle --> Recording : start
  Recording --> Recording : frame, t and recOffset updated
  Recording --> Review : stop
  Review --> Recording : next start
  note right of Recording
    Instance memory, per tab.
    The recorder keeps recording while rAF and t stop.
  end note
```

**Invariants.** `t` tracks the recording's time, so minute k of the ribbon plays minute k of the file. Broken after any
stall or hidden stretch and below 20 frames a second, because `t` adds at most 0.1 s a frame of a `dtMs` the engine
already caps at 50 ms (`js/scenes/guided.js:2876`, `js/practice-engine.js:1081`) and the chapters all use the last
frame's single offset (`js/scenes/guided.js:2879`, `:2917`). See SM-MOD-04.

**Talks to, and the copy it can disagree with.** The engine's `elapsedMs` and `recording` (`js/practice-engine.js:1102`)
and the chapter player. Its `t` disagrees with the recording file itself, which is the copy that is right.

### M6. Range adapter and octave shift

**What it is for.** With "Rango (auto)" on, the adapter watches for a singer stuck on a stable pitch five semitones or
more short of the target after a real attempt toward it, and moves the material an octave (`js/range-adapter.js:114-214`).
The buttons move it by hand. The shift is stored (`js/app.js:454-461`) and read once at boot (`:428-452`).

```mermaid
stateDiagram-v2
  direction LR
  state "AutoOff, Rango off" as AutoOff
  state "Watching, no pending" as Watching
  state "Pending, side and since" as Pending
  state "CoolingDown, 10 s after a shift" as Cooling
  state "Shift from -2 to +2, vt_octave_shift" as Shift
  [*] --> Shift : boot reads the two keys
  Shift --> Watching : auto on
  Shift --> AutoOff : auto off
  Watching --> Pending : plateau 5 semitones short after a try
  Pending --> Watching : near target, other side or 450 ms silent
  Pending --> Cooling : confirmed 350 ms later, shift stored
  AutoOff --> Cooling : minus or plus button, shift stored
  Watching --> Cooling : minus or plus button, shift stored
  Cooling --> Watching : 10 s later
  Watching --> Watching : target changes, history kept
  classDef stored fill:#dbe8ff,stroke:#2f5fa8,color:#111
  class Shift stored
  note right of Shift
    The shift and auto keys are per browser,
    shared by every profile, not synced.
    The detector is per tab, in memory.
  end note
```

**Invariants.**
- A shift needs evidence gathered against the target asked now. Broken: the 3.2 s history keeps samples sung to the
  previous target, and the plateau test compares their mean with the new one (`js/range-adapter.js:146-148`,
  `:238-253`). See SM-MOD-05.
- The shift belongs to the singer. Broken: one value per browser, shared by all practice profiles
  (`js/app.js:434-437`). See SM-MOD-08.
- A shift clears the history and starts the cooldown, whether automatic or by hand (`js/range-adapter.js:72-78`).
  Holds.

**Talks to, and the copy it can disagree with.** The modes that re-aim on a shift, the piano's progression transpose
and the highway range (`js/app.js:503-572`). Two tabs each hold `state.octaveShift` in memory and overwrite the key
on their next shift, with no storage listener, so the last writer wins. A profile switch keeps the previous singer's
shift, and another device starts at its own stored value.

### M7. Pitch challenge and listen gate

**What it is for.** s9 pitch match plays a reference note, holds the game for a listen window, then lets the game
count the voice; 800 ms within 35 cents locks the note and plays the next (`js/pitch-game.js:17`, `:176-180`,
`:220-240`, `js/practice-modes.js:6298-6309`, `:6178-6212`, `js/app.js:4435-4458`).

```mermaid
stateDiagram-v2
  direction LR
  state "NoChallenge" as NoChallenge
  state "Listen, gameHold, 1.8 s" as Listen
  state "Sing, game counts the voice" as Sing
  state "Locked, next note plays 4 s" as Locked
  state "TimedOut, kept as sung, not cleared" as TimedOut
  state "RoundDone, Otra ronda" as RoundDone
  state "Review, patches from the gate" as Review
  [*] --> NoChallenge
  NoChallenge --> Listen : take starts, eight notes drawn
  Listen --> Sing : 1.8 s passed, note may still ring
  Sing --> Locked : 800 ms within 35 cents, any source
  Sing --> TimedOut : 5 s from the first sung frame, no lock
  Locked --> Listen : next note aimed
  Locked --> RoundDone : eighth note locked
  TimedOut --> Listen : next note aimed
  TimedOut --> RoundDone : eighth note
  Listen --> Review : Stop
  Sing --> Review : Stop
  RoundDone --> Review : Stop
  note right of Sing
    Memory only, per tab.
    The game object is shared by every pitch exercise of the page.
    The rating reads the game as the take's Stop kept it,
    state.rate.pitch, not this shared object, which the
    next Start resets before it knows its take will go live.
  end note
```

**Invariants.** Nothing scores or locks while the reference rings, as `docs/39-EXERCISE-VISUALS.md` and
`js/pitch-visualizer.js:1408-1410` claim. Broken: the window is a fixed 1.8 s (`js/practice-modes.js:6215`,
`:6200-6206`) against a 4 s sustained note that holds until 3.55 s (`js/app.js:4639-4642`, `js/piano.js:363-371`).
See SM-MOD-03.

A note the learner sings for 5 s without locking times out (`timeOutChallengeNote`, `js/pitch-game.js:249`): the game
moves on without a ✓ or a lock's credit, and the note is kept with the take as it was sung, raw cents measured
without the target (docs/74 section 6). A learner who stops singing is never timed out; the clock starts at the
note's first sung frame.

**Talks to, and the copy it can disagree with.** `VTPiano.playRefPitch` and the engine's frames, taken with echo
cancellation off (`js/practice-engine.js:412`). The piano's own `isSounding()` (`js/piano.js:702-738`) knows the
note is still ringing; this gate does not ask it.

### M8. Piano

**What it is for.** The piano plays reference notes, progressions and loops on the shared context, and decides what is
sounding now. A stop number drops every sound still waiting for its context (`js/piano.js:808-815`, `:833-868`), and
a progression checks it after its own wait (`:864-980`).

```mermaid
stateDiagram-v2
  direction LR
  state "NoContext" as NoContext
  state "SuspendedOrInterrupted" as Suspended
  state "RunningSilent" as Silent
  state "RunningRefNote" as RefNote
  state "RunningProgressionPass" as Pass
  state "RunningLoop" as Loop
  state "Closed, ensure recreates" as Closed
  [*] --> NoContext
  NoContext --> Suspended : ensure
  Suspended --> Silent : visible, pageshow, focus or pointerdown
  Suspended --> Silent : keep-alive resume while live
  Silent --> RefNote : playRefPitch, no stopAll meanwhile
  Silent --> Pass : playProgression once
  Silent --> Loop : playProgression loop
  RefNote --> Silent : note ends or stopAll
  Pass --> Silent : pass ends or stopAll
  Loop --> Silent : stopAll
  Silent --> Suspended : OS or tab policy
  Closed --> Suspended : ensure
  note right of Silent
    Memory only, per tab.
  end note
```

**Invariants.** `isSounding()` is true while a voice rings (`js/piano.js:702-738`); only `onsetReps` and
`resonanceZone` consult it (`js/practice-modes.js:8946`, `:10319`). Holds, and the pitch challenge's failure to
consult it is SM-MOD-03.

**Talks to, and the copy it can disagree with.** The modes through their sound helpers, the chime, the resonance
samples and the page's keep-alive (`js/app.js:5575-5591`). Tabs are independent: two tabs can play at once.

### M9. Placement A/B takes

**What it is for.** The placement exercise records two short takes, A and B, from the frames into memory (at most
30 s each), then lets the learner play them back and compare (`js/practice-modes.js:10533-10968`). A take starts on
150 ms of sound and ends after 1.8 s of silence, at 29.5 s, or on "Toma lista" (`:10879-10917`, `:10673-10684`).

```mermaid
stateDiagram-v2
  direction LR
  state "AWaiting" as AWaiting
  state "ARecording" as ARecording
  state "BWaiting, play A allowed" as BWaiting
  state "BRecording" as BRecording
  state "Listen, compare A and B" as Listen
  state "Review" as Review
  state "Playing A or B, mic ignored" as Playing
  [*] --> AWaiting
  AWaiting --> ARecording : 150 ms of sound, nothing playing
  ARecording --> BWaiting : 1.8 s silence, 29.5 s or Toma lista
  ARecording --> AWaiting : too short, dropped
  BWaiting --> BRecording : 150 ms of sound, nothing playing
  BRecording --> Listen : the same end rules
  BRecording --> BWaiting : too short, dropped
  Listen --> BWaiting : take B again
  BWaiting --> Playing : play A
  Listen --> Playing : play A or B
  Playing --> Listen : ends, unmount or Start
  AWaiting --> Review : onStop
  BWaiting --> Review : onStop
  Listen --> Review : onStop
  note right of Playing
    Instance memory, per tab, lost on reload by design.
  end note
```

**Invariants.**
- Playback is never recorded as a take: frames during playback and for 0.4 s after are ignored (`_mute`,
  `js/practice-modes.js:10883-10886`). Holds.
- Playback stops when the panel goes (`js/practice-modes.js:10841-10860`). Holds.

**Talks to, and the copy it can disagree with.** The shared context for playback. Nothing leaves memory, so there is
no other copy.

### M10. Breath pacer and mode ticker

**What it is for.** The breath pacer cycles inhale, hold and exhale on frame time (at most 0.25 s a frame,
`js/practice-modes.js:9234-9265`). A paced or silent mode with no live engine is driven by the page's own rAF ticker
with empty frames marked `noMic` (`js/app.js:5559-5560`, `:5609-5630`).

```mermaid
stateDiagram-v2
  direction LR
  state "Inhale" as Inhale
  state "Hold, skipped at 0 s" as Hold
  state "Exhale" as Exhale
  state "Review" as Review
  [*] --> Inhale
  Inhale --> Hold : inhale length reached
  Inhale --> Exhale : hold length is 0
  Hold --> Exhale : hold length reached
  Exhale --> Inhale : cycle done, cycles plus one
  Inhale --> Review : onStop
  Hold --> Review : onStop
  Exhale --> Review : onStop
  note right of Exhale
    Instance memory, per tab.
    Frames from the engine, or from the page ticker.
  end note
```

**Invariants.** Exactly one frame source: the ticker runs only when the engine is not live (`js/app.js:5559-5560`) and
stops itself when the take is not live or no mode is mounted (`:5613-5616`). Holds.

**Talks to, and the copy it can disagree with.** `VTViz.Timeline` and the chime. With the page hidden, rAF stops and
the pacer freezes while the step timer keeps wall time (SM-MOD-06).

### M11. Canvas surface

**What it is for.** A mode's picture is a canvas surface that queues one draw per animation frame and throttles its
caption (`js/exercise-viz.js:245-289`).

```mermaid
stateDiagram-v2
  direction LR
  state "Alive" as Alive
  state "DrawQueued, one rAF" as DrawQueued
  state "CaptionPending, timer" as CaptionPending
  state "Destroyed, ctx null" as Destroyed
  [*] --> Alive
  Alive --> DrawQueued : draw
  DrawQueued --> Alive : frame drawn
  Alive --> CaptionPending : caption throttled
  CaptionPending --> Alive : caption shown
  Alive --> Destroyed : destroy
  DrawQueued --> Destroyed : destroy, rAF cancelled
  CaptionPending --> Destroyed : destroy, timer cleared
  note right of Alive
    Instance memory, per tab.
  end note
```

**Invariants.** No frame or timer after destroy: the observer is disconnected and both animation frames and the caption
timer are cleared (`js/exercise-viz.js:290-297`). Holds.

**Talks to, and the copy it can disagree with.** The scene painters. No other copy.

### M12. Piano play-mode boxes

**What it is for.** Two checkboxes and a select tell the piano whether to play chords, an arpeggio or one note
(`js/app.js:3933-3963`). Opening an exercise sets a default (`:3638-3643`); the learner's changes keep the two boxes
exclusive (`:8390-8405`).

```mermaid
stateDiagram-v2
  direction LR
  state "Chords, both unticked" as Chords
  state "Arpeggio" as Arpeggio
  state "OneNote" as OneNote
  state "BothTicked, contradictory" as BothTicked
  [*] --> OneNote : piano exercise opened
  [*] --> Arpeggio : autoArpeggio exercise opened
  OneNote --> Arpeggio : learner ticks Arpegio
  Arpeggio --> OneNote : learner ticks 1 nota
  OneNote --> Chords : learner unticks
  Arpeggio --> Chords : learner unticks
  Chords --> OneNote : learner ticks 1 nota
  Chords --> Arpeggio : learner ticks Arpegio
  OneNote --> BothTicked : Start on an autoArpeggio exercise
  BothTicked --> Arpeggio : learner unticks 1 nota
  BothTicked --> OneNote : learner unticks Arpegio
  note right of BothTicked
    DOM only, page-wide, not stored.
    The piano reads BothTicked as one note.
  end note
```

**Invariants.** At most one of "1 nota" and "Arpegio" is ticked. Broken: `soundPlan` ticks Arpegio by script without
unticking "1 nota" or syncing the select (`js/app.js:4659-4661`). See SM-MOD-10.

**Talks to, and the copy it can disagree with.** `VTPiano.playProgression` options (`js/app.js:4198-4212`,
`js/piano.js:890-896`) and the chord scheduler of the pitch modes. The select is a third copy that `soundPlan` leaves
behind.

## Issues found

Statuses are read on branch `claude/project-thread-0x2uc3` (main plus the open PR #59, whose ledger rows are in
`docs/41-FORENSIC-AUDIT-2026-11-02.md`). The independent verifier's verdicts (42 so far) cover accounts, sync, billing
and payments; none covers a finding of this part yet, so every row below is "Not yet verified". Where the inventory
or PR #59's tests reproduced a defect, the Verified column says so, but that is not an independent verdict.

| ID | Severity | What goes wrong | Root cause (file:line) | Status | Verified |
| --- | --- | --- | --- | --- | --- |
| SM-PRA-01 | medium | A learner who sang a minute and spent half an hour in another app was told "31:00 de 5:00 ✓", and the day was credited 31 minutes. | `js/app.js:2877-2891` (clock ran from Start to Stop), `js/app.js:5943-5948` (the timer's run counted), the hide handler never paused it | Fixed in PR #59 (QA-77) and on main: the rate ladder reads the practice clock (SM-MOD-07), and "Otra vez" after a Save starts the step's clock again | Verified (tests/practice-hidden-time.spec.js; mutants LF6 to LF8, LF19, LF20, LF22, LF30) |
| SM-PRA-02 | medium | With Grabarme on, a recorder that fails mid-take switches the microphone off while the page still says "En vivo": nothing is measured or recorded for the rest of the take, and no Retry is offered. | `js/practice-engine.js:750-753`, `:760-761` (stop handler releases the live stream), `:531` | Open | Not yet verified (the inventory reproduced it against the real engine) |
| SM-PRA-03 | medium | After Stop on a recorded take, if the browser never sends the recorder's stop event, the microphone light stays on and the take never appears. | `js/practice-engine.js:799-807`, `:833-836` (release waits on one event, no timeout) | Open | Not yet verified (the inventory reproduced the mechanism; the browser fault is from field reports) |
| SM-PRA-04 | low | A double tap on Detener starts a new take at once, wipes the summary just shown, and can drop the first take's recording. | `js/app.js:4559-4567` (Start shown at once in the same slot, `index.html:555-556`), `js/practice-engine.js:762` | Open | Not yet verified (the inventory reproduced the engine side) |
| SM-PRA-05 | low | A double tap on "Guardar toma" saves the same recording twice in Historial. | `js/app.js:6257-6267`, `js/storage.js:566` | Open | Not yet verified |
| SM-PRA-06 | low | After "Puntuar ahora" on the leave question, a learner who starts another take instead is sent home after a later, unrelated save. | `js/app.js:3081`, `:5090-5142` (Start keeps `pendingLeave`), `:6817-6819` | Fixed in PR #66 (QA-96): a Start drops the way out, and one a rating took is not taken over a take started in its 400 ms | Verified (tests/practice-hidden-time.spec.js, "QA-96 a take started after Puntuar ahora keeps the learner on its page"; mutants LF85 to LF87, LF86b) |
| SM-PRA-07 | low | The hold pills of a hold exercise show the last take's engine holds, including speech phrases the app chose not to keep, from another exercise or profile. | `js/app.js:7154-7155`, `js/practice-engine.js:702` | Open | Not yet verified (the inventory reproduced the engine side) |
| SM-PRA-08 | low | The start toast says "grabando" when no recorder started, and after Stop no take appears and nothing says why. | `js/app.js:5598-5600`, `js/practice-engine.js:594-603` | Open | Not yet verified |
| SM-PRA-09 | low | Descartar empties the card, but the engine keeps the take's blob and URL until the next recorded take. | `js/app.js:6274-6277` | Open | Not yet verified |
| SM-PRA-10 | low | Stop and Start again while the browser is still answering the wake-lock request leaves the new take without a wake lock, so the screen may lock. | `js/wake-lock.js:58-66`, `:84-91` | Open | Not yet verified |
| SM-PRA-11 | low | An error thrown after the microphone opened resets the page to "ready" but leaves the microphone open and analysing. | `js/app.js:5136-5141` | Open (no throwing path known today) | Not yet verified |
| SM-MOD-01 | medium | On the rate ladder, reading the review after Detener and then leaving through "Puntuar ahora" saved and scored 7 minutes for a 3-minute take; a way out with no take also wiped the take's summary. | `js/practice-modes.js:636` (minutes measured when asked), `stopPractice` with no live guard | Fixed in PR #59 (QA-78); the ladder now reads the practice clock, so a second ask answers the same, and a Start that never went live leaves the card alone | Verified (tests/practice-hidden-time.spec.js, QA-78 cases; mutants LF9, LF10, LF32) |
| SM-MOD-02 | medium | A take left playing in the rating card played on through the next take: the microphone heard it as the learner, logged its holds, and recorded it again. | `js/practice-engine.js:412` (no echo cancellation), Start never paused the take player | Fixed in PR #59 (QA-79) and its follow-up: a take player started during a live or starting take is paused again, with a toast whose words follow what is true then (`bindTakePlayerGuard`, `stoppedPlayerToast`, QA-92); while a take that records is under way the card's unsaved recording says under it how to keep it (`paintTakeKeepNote`, QA-96) | Verified (tests/practice-hidden-time.spec.js, QA-79 and QA-92 cases; mutants LF11, LF31, LF42, LF44, LF66, LF66b to LF66f, LF89 to LF92) |
| SM-MOD-03 | medium | On s9 pitch match, staying silent while the 4 s reference rings can lock the note and earn the accuracy score: the speakers sing it. | `js/practice-modes.js:6215`, `:6200-6206`, `js/app.js:4446-4447`, `js/piano.js:363-371` | Open | Not yet verified |
| SM-MOD-04 | medium | On v7 record and review, after a tab switch or on a slow phone, "Minuto 1" plays the wrong part of the recording and the take's length reads short. | `js/scenes/guided.js:2876-2879`, `:2917` | Open | Not yet verified (the inventory reproduced it with the real `guided.js`) |
| SM-MOD-05 | low | With auto range on, an in-tune singer's normal reaction to a leap of five semitones or more makes the app move the material an octave and remember it. | `js/range-adapter.js:146-148`, `:170`, `:238-253` | Open | Not yet verified (the inventory simulated it with the real file) |
| SM-MOD-06 | low | A guided step left for a while ends on its wall-clock timer with the guide part-way ("Esta toma llegó al paso 2 de 4"). | `js/app.js:6974-7002` (wall clock), `js/scenes/guided.js:91-100` (at most 1 s a frame) | Partly fixed in PR #59 (QA-77): the hidden time is no longer credited; the timer stays on wall time by choice, so the early end is Open | Not yet verified |
| SM-MOD-07 | low | On v1 diction, a take with time spent in another app puts the wall-clock minutes in "Minutos practicados" and scores them, while the card's time line says the shorter time. | `js/practice-modes.js:636`, `js/app.js:697-698`, `js/metrics.js:68-69` | Fixed on main (2026-11-27): the ladder reads the app's practice clock (`ctx.practicedSec`) | Verified (tests/practice-hidden-time.spec.js, the rate-ladder cases; mutant LF20) |
| SM-MOD-08 | low | The octave shift is one value per browser, so a household profile inherits another singer's register. | `js/app.js:434-437`, `:454-461` | Open | Not yet verified |
| SM-MOD-09 | low | Switching the language while the microphone prompt is up and then refusing leaves the exercise panel in the old language. | `js/app.js:11967`, `:5542-5546` | Open | Not yet verified |
| SM-MOD-10 | low | Ticking "1 nota" and then pressing Empezar on an arpeggio exercise shows both boxes ticked while the piano plays one note. | `js/app.js:4659-4661` | Open | Not yet verified |
| SM-MOD-11 | low | On v1 diction, "Siguiente peldaño" works before Empezar and announces a rung with nothing running. | `js/practice-modes.js:483-484` | Open | Not yet verified |
| SM-MOD-12 | low | An octave change during an s9 take briefly shows the C chord's lane instead of the note to match; the branch written for the challenge never runs. | `js/app.js:522-531` tested before `:532-541` | Open | Not yet verified |
| SM-MOD-13 | low | Leaving a recorded guided drill before its recording arrives leaves up to 30 retry timers and one stray Audio element. | `js/scenes/guided.js:2187-2190`, `:2222-2238` | Open | Not yet verified |
| SM-MOD-14 | low | `createPhaseRunner` has no caller; a mode that reused it would lose its first phase to the time spent before Start. | `js/practice-modes.js:146-181` | Open | Not yet verified |

**SM-PRA-01. Hidden time was credited as practice.** Before PR #59: open `s4-lip-trills` (5 minutes), press Empezar,
sing for 60 s, switch to another app for 30 minutes, come back. Nothing paused `sessionPractice.liveSince`. The hide
handler recorded the 60 s, and on return the wall-clock step timer had run out, so `tickTimer` (`js/app.js:6985-7002`)
recorded `getPracticedSec()`, 1,860 s: the History entry got 1,860 s, the day ledger 1,800 s more, the time metric full
marks, and the card read "31:00 de 5:00 ✓". The engine already refused to credit time it could not hear
(`js/practice-engine.js:1183-1188`); the take's clock had the opposite policy. Fix applied (QA-77): on hide the clock is
flushed and paused (`pausePracticeClock`, `js/app.js:8542-8547`), on show it resumes from the return
(`resumePracticeClock`, `:8550-8557`), and `takeTimes` subtracts the hidden span from the timer's run (`:5946`,
`hiddenSec` at `:2864-2868`). The route a game would take, pausing the whole take while hidden, was rejected because
browsers that keep capturing in the background would then hold the microphone open with nobody there. Trade-off: a
learner who comes back after the step's time finds the take ended and credited with the time they were there, and a
desktop learner singing along to a backing track in another tab is now credited nothing for that time. The rate ladder
measured its minutes on the wall clock until 2026-11-27 (SM-MOD-07).

**SM-PRA-02. A recorder that stops by itself kills the take's microphone.** Open an exercise with Grabarme ticked, or
one that records by itself, and press Empezar. Mid-take the recorder fails; the MediaStream Recording specification
fires `error` and then `stop` on a fatal recorder error, such as an encoder failure. `recorder.onstop` runs
`releaseTracks()` (`js/practice-engine.js:750-753`, `:761`): every track of the live stream is stopped and
`this.stream` becomes null while `running` stays true. A track stopped by script fires no `ended` event, and
`stillOwned()` is false anyway (`:531`), so audio recovery hears nothing. The analyser reads an ended source: the pill
says "En vivo", the meter is flat, holds and games never count, until Stop or the timer. The partial recording is
delivered mid-take, so the rating card opens while the take runs (`js/app.js:6278`). Suggested fix: in `onstop`,
release the tracks only when the take is over (`!this.running || this.stream !== stream`); when the recorder ends
while the take is live, set `recording` to false, keep the stream, add `recorder.onerror`, and send a status such as
`recorder-ended` that the page shows as "the recording stopped, practice goes on". Trade-off: starting a second
recorder silently would split one take into two files, which the take player and Historial cannot join; telling the
learner keeps one file and keeps the measurement. Test: a fake recorder that stops by itself mid-take must leave the
track live, `running` true and frames flowing, and must turn red on the current code.

**SM-PRA-03. Stop waits for one browser event to close the microphone.** Record a take and press Detener. `stop()`
calls `mediaRecorder.stop()` and, because a recorder is stopping, leaves the tracks live for the stop handler to
release (`js/practice-engine.js:799-807`, `:833-836`). Developers report that on iOS 15 that event sometimes never
fires (Apple Developer Forums thread 694207, cited by the inventory). Then the microphone indicator stays on after
Stop, `this.stream` still points at the old stream, the chunks gathered are never assembled, and nothing is shown.
The next Start overwrites `this.stream` (`:668`) and the old capture is never stopped; on iOS two captures can mute
each other. Suggested fix: arm a watchdog of about 3 s in `stop()`; if `onstop` has not run by then, stop the tracks,
drop the stream if the engine still points at it, and deliver `new Blob(chunks)`; make the handler and the watchdog
safe to run twice. Trade-off: a watchdog that fires before a slow but healthy stop event delivers a take without its
last slice (at most 250 ms); 3 s is far above the normal delay and keeps the promise that Stop closes the microphone,
which matters more than the slice.

**SM-MOD-01. A mode was asked for its result on every way out.** Before PR #59: open v1 diction (the rate ladder),
press Empezar, read for 3 minutes, press Detener: the summary says 3 minutes and "Minutos practicados" is 3. Read the
review for 4 minutes, tap Inicio, and choose "Puntuar ahora" on the leave question. `stopPractice(true)` asked the
mode for its result again, `rateLadder.onStop` measured `performance.now() - wallStart` at that moment
(`js/practice-modes.js:636`) and patched 7, `applyMetricPatches` kept the larger number (`js/app.js:697-698`), and
the save scored 7 minutes against the 5-minute target (the typed minutes win over the clock, `js/metrics.js:68-69`).
A routine step paused with Pausar after 5 minutes on the page patched 5 from a mode that had never started. Any way
out with no take also replaced the card's summary. Fix applied (QA-78): `stopPractice` notes whether a take was live
or starting before it resets (`js/app.js:5771`), and only then asks the mode for its result and writes the summary
(`:5780`, `:5788`). Rejected route: making each mode's `onStop` idempotent, which leaves the next mode free to repeat
the mistake; one choke point covers them all. Trade-off: a mode can no longer be asked for its result after the take,
and none was. What is left: `rateLadder.onStop` still measures when asked, so it still counts hidden time
(SM-MOD-07), and a stop in the instant before the fresh instance is mounted asks the previous one (see "Useless or
contradictory states").

**SM-MOD-02. The last take played into the next take's microphone.** Before PR #59: stop a recorded take on s1 vocal
fry, press play on the rating card's player, and press Empezar while it plays. The engine opens the microphone with echo
cancellation off (`js/practice-engine.js:412`), so the replay through the speakers was analysed as the learner: its
holds went into `vt_hold_logs_v1` (`js/app.js:5581-5599`), the hold value moment fired at 8 s, the mode counted it, and
the new recording contained it. Fix applied (QA-79): Start pauses every take player, the rating card's and History's
(`audio.audio-player`, `js/app.js:5313-5321`, `:6593`, `:7850`, `:7889-7891`), before anything else (`:5370`). Rejected
route: echo cancellation, which bends the pitch and level the exercises measure. The old take's player stays enabled
during the new take (`js/app.js:6593`), and since the follow-up (QA-86) a player that starts while a take is live or
starting, by ▶, a media key or the system's Now Playing control, is paused again at once and the learner is told why
(`bindTakePlayerGuard`, `js/app.js:5328-5340`); since QA-92 the toast says what is true then (`stoppedPlayerToast`).
Trade-off: a learner cannot listen back while a take runs, and the player stays enabled, so a press is answered by the
toast rather than prevented.

**SM-MOD-03. The s9 listen gate opens while the reference still rings.** Open s9 pitch match on laptop or phone
speakers with sustain on (4 s by default, `js/app.js:4639-4642`). A note locks, and `onChallengeNoteLocked` plays the
next note for 4 s (`js/app.js:4446-4447`); a sustained note holds until 3.55 s (`js/piano.js:363-371`). The mode
starts its listen phase with the game held (`js/practice-modes.js:6298-6309`) and releases it after 1,800 ms
(`:6215`, `:6200-6206`). The learner follows the cue to hear the whole note first and stays silent. The microphone,
with no echo cancellation, hears an in-tune tone; the highway feeds it to the game
(`js/pitch-visualizer.js:1410`), and the game locks after 800 ms in zone (`js/pitch-game.js:17`, `:176-180`), about
2.6 s after the note began. The next note repeats the cycle. The gate of the sing phase is fed the same frames
(`js/practice-modes.js:6207-6212`), so the `matches`, `accuracy` and `precision` patches (`:6252-6257`) describe the
piano. This contradicts `docs/39-EXERCISE-VISUALS.md`, which says the listen window scores nothing and that drills
ignore a ringing reference; VT-015 in `docs/40-PRODUCTION-AUDIT-2026-11-01.md:165` names reference bleed in general
and stays Open. Suggested fix: keep `gameHold` and skip `gate.feed` while `VTPiano.isSounding(0.25)` is true, with
1.8 s as a minimum, as `onsetReps` and `resonanceZone` already do (`js/practice-modes.js:8946`, `:10319`). Trade-off:
with a long sustain the learner waits for the note to end before the game listens, which slows the drill; the other
route, capping the reference at the listen window, keeps the pace but gives a shorter note to match. Headphones avoid
both, but the app cannot assume them. Test: a fake piano whose `isSounding` stays true for 4 s, with frames at the
target pitch, must lock nothing before 4.25 s, and must turn red with the fixed 1.8 s.

**SM-MOD-04. The take ribbon maps every minute through one offset.** Open v7 record and review. Speak for 4 minutes,
switch to another tab for 30 s (animation frames stop, the MediaRecorder keeps recording), come back, speak 2 more
minutes, and press Detener. `Take.t` adds at most 0.1 s a frame of a frame time the engine caps at 50 ms
(`js/scenes/guided.js:2876`, `js/practice-engine.js:1081`), so the gap adds 0.05 s, while `rec`, the engine's wall
time since start (`js/practice-engine.js:1102`), jumps 30 s. `recOffset = rec - t` (`js/scenes/guided.js:2879`) is
then 30 s and is applied to every chapter (`:2917`): Minuto 1 plays 0:30 to 1:30 of the recording, Minuto 1 to
Minuto 4 are all 30 s late, the first 30 s cannot be reached, and the playhead reads `P.pos - recOffset` (`:2714`). The inventory
reproduced this with the real `guided.js` (a 390 s recording, a 360.1 s ribbon, Minute 1 at 30 to 90 s). Below 20
frames a second the same happens gradually: at 15 fps `t` runs at 75 %, so a 10-minute take reads 7:30 and the review
line judges it shorter than it was. Suggested fix: keep a mark of `t` and `rec` at each minute boundary, as the
drill's `Run` does for its steps (`js/scenes/guided.js:167-170`), build each chapter from its own marks, and advance
`t` on `frameSec` (wall time, at most 1 s a frame, `:97-100`). Trade-off: on wall time, a hidden stretch counts toward
the ribbon's length, which is true of the file (it holds that stretch as room sound) but makes the five-minute mark
easier to reach; the per-minute marks alone fix the chapters without changing how the length is judged.

**SM-MOD-07. The rate ladder counted hidden time as minutes read (fixed on main 2026-11-27: `onStop` reads
`ctx.practicedSec`, `js/practice-modes.js:636`; what follows is the defect as found).** Open v1 diction (a 5-minute
step), press Empezar, read for one minute, answer a message in another app for two minutes, come back and press Detener.
The take's clock now leaves the two hidden minutes out (QA-77), so the card's time line reads "1:00 de 5:00". The mode's
own result is measured when asked, from `performance.now() - wallStart` (`js/practice-modes.js:636`), so it patches
`duration: 3`; `applyMetricPatches` writes 3 into "Minutos practicados" (`js/app.js:697-698`), and on Save a typed
minute wins over the clock (`js/metrics.js:68-69`), so the score line reads "3:00 de 5:00" under a card that said 1:00,
and the stored metric says 3 minutes where the entry's `durationSec` says 60. Reproduced for this document by running
the real `js/practice-modes.js` in Node with a fake clock: one visible minute of frames followed by four hidden minutes
gives `{"duration":5}`. Suggested fix: measure the minutes from the frames, as `sovtFlow` does with its flow seconds
(`js/practice-modes.js:6759`), using the uncapped `wallDtMs` capped at 1 s a frame as the guided `Run` does
(`js/scenes/guided.js:97-100`); or pass the app's practised seconds to `onStop`. Trade-off: frame time alone
under-counts on a phone that drops frames unless it uses `wallDtMs`; passing the app's clock keeps one source of truth
but couples every mode to the page. Test: one visible minute and two hidden minutes give a `duration` of 1, red on the
current code.

## Useless or contradictory states

- **LiveOnDeadInput** (P1). `running` is true while the stream is null and its tracks have ended, and nothing leaves
  it but Stop (`js/practice-engine.js:750-753`, `:760-761`). It contradicts the page's "En vivo". Not harmless:
  SM-PRA-02.
- **Stranded** (P2). A flushing recorder whose stop event never comes never leaves, and keeps the microphone on. Not
  harmless: SM-PRA-03.
- **Delivered after Descartar** (P2, P8). The engine keeps a take the card says was discarded, and
  `currentTakeUrl()` returns it (`js/scenes/guided.js:336-342`). Low harm: one blob at a time, and the guided panel
  excludes it from the next take (`:2193`). SM-PRA-09.
- **The legacy recorder** (P9). Every state but Idle and Cleared is unreachable from the interface
  (`index.html:852-854`); the app keeps calling `clear()` on it (`js/app.js:3092` and five more). Harmless dead code,
  but it is what Descartar clears by mistake.
- **The legacy hold timer.** `startHold` has no caller and `holdRunning` is never true (`js/app.js:7108-7117`), so
  every `stopHold()` call (`:3090`, `:3100`, `:3187`, `:8008`) takes its first branch. Harmless dead code.
- **StandaloneRunning** (P13). The pitch picture's own microphone run (`js/pitch-visualizer.js:1304`) has no caller.
  Harmless.
- **The engine's hold list after the take** (P3). `engine.holds` outlives the take, the exercise and the profile
  (`js/practice-engine.js:702`) and is preferred over the stored log (`js/app.js:7154-7155`). Not harmless:
  SM-PRA-07.
- **SaveThenLeave under a new take** (P5). Gone since QA-96: a Start drops the way out, and a rating's way out is not
  taken over a take started in its 400 ms.
- **HiddenPaused next to a running step timer** (P6, P7). Since PR #59 the take's clock and the step timer disagree on
  purpose while the page is hidden, and `takeTimes` reconciles them (`js/app.js:5946`). Harmless by design; the rate
  ladder's minutes, the copy left unreconciled until 2026-11-27, read the take's clock (SM-MOD-07).
- **Refused, carried to a new stretch** (P12). The wake-lock refusal belongs to an earlier Start (`js/wake-lock.js:58-66`).
  Low harm: SM-PRA-10.
- **RunningButFrozen** (P11). The context says running while its clock stands still. It contradicts itself by nature
  (a WebKit fault), and the engine's clock watch and the fresh-context rebuild handle it
  (`js/practice-engine.js:874-900`, `js/piano.js:558-575`). Harmless as handled.
- **Starting with the previous instance mounted** (M1). `practiceStarting` is true from `js/app.js:5108`, but the fresh
  instance is mounted only after the piano unlock is awaited (`:5115-5118`). A leave in that instant counts as a take
  (`hadTake`, `:5771`) and asks the preview instance, or the previous take's reviewed one, for its result again.
  Harmless today: the unlock takes milliseconds, and the rate ladder, the one mode that measures wall time on
  `onStop`, has no piano (`js/exercises-data.js:38`, v1-diction's `audio.piano: false`), so it never awaits there.
- **StartRefused** (M1). The mode stays started and never reviewed, and since PR #59 no later stop asks it for a
  result, so it lingers until the next Start or redraw remounts it. Harmless for data; it is also where
  `langChangedMidTake` now stays true until the next take's Stop (`js/app.js:5811`, `:11967`), which keeps the
  old-language panel of SM-MOD-09 on screen.
- **Reviewed asked again** (M2, M3). `onStop` has no guard (`js/practice-modes.js:304-307`); since PR #59 only the
  instant above reaches it. Harmless now.
- **Preview with Next rung enabled** (M3). A control for a take that is not running (`js/practice-modes.js:483-484`).
  Harmless to data, since Start remounts; misleading (SM-MOD-11).
- **Attaching after Destroyed** (M4). Retries go on for up to 3 s on a destroyed panel (`js/scenes/guided.js:2222-2238`).
  Low harm: SM-MOD-13.
- **The challenge branch of the octave shift** (M6). Unreachable for the only challenge exercise, which also lists
  progressions (`js/app.js:522-541`, `js/exercises-data.js:1601`). Low harm: SM-MOD-12.
- **Shift per browser over profiles** (M6). `vt_octave_shift` and `vt_range_auto` say one register for every singer of
  the browser, against the profile's own history. Not harmless for a household: SM-MOD-08. `vt_mic_sens` has the same
  scope (`js/app.js:8135`), which is harmless, since sensitivity belongs to the microphone rather than the singer.
- **BothTicked** (M12). "1 nota" and "Arpegio" both ticked, with the piano playing one note (`js/app.js:4659-4661`,
  `:3933-3937`). Contradictory and visible: SM-MOD-10.
- **`createPhaseRunner`** (M2). A whole phase machine with no caller (`js/practice-modes.js:146-181`). Its first tick
  measures from construction, so a runner built at mount would lose its first phase to the preview. Harmless today,
  a trap for reuse: SM-MOD-14.
