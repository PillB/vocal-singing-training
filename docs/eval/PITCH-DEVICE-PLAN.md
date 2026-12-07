# Pitch detector: what needs a real phone

The bench measurements in [the model card](./PITCH-DETECTOR-MODEL-CARD.md)
run on recordings and synthetic audio. Three questions can only be settled on
devices: how loud the app's own piano is at the microphone, how long a sung
sound takes to reach the screen, and how much of a frame the detector takes on
a slow phone. This is the protocol for each, what the bench already says, and
the pass line.

Devices: one low-end Android (2 to 3 GB of RAM, a 2020-or-older budget chip,
Chrome) and one iPhone (an SE of the 2nd or 3rd generation is the slow end that
still gets current iOS, Safari). Both on the app's production build, sound on,
"Auto piano" on, mic sensitivity at its default.

## 1. The app's piano heard as the learner

**Bench** (`node qa/eval/piano-bleed.mjs`, `tests/node/piano-bleed.test.mjs`):
the trill scale's own reference note (js/piano.js playNote, 1.2 s, through a
full-range speaker or a phone speaker modelled as a 250 Hz high-pass), with
the learner silent. The trill has the shortest guard of the modes that sound a
reference (its gate is shut for 250 ms of a 1.2 s note; the guided drills and
spaced steps stop listening for 1.8 s, the pitch zone treats time in tune as
provisional while the note rings).

| Piano at the mic, re a voice at −30 dBFS | Engine scores the note (any mode with no guard) | Trill credits it | Steps completed by the piano alone |
| --- | --- | --- | --- |
| −20 dB | 11–12 % of the note's frames (its attack) | 0 % | 0 |
| −10 dB | 21–23 % | 0 % | 0 |
| 0 dB (as loud as the voice) | 33–35 % | 11 % | 0 |
| +10 dB | 45–46 % | 23 % | 0 |

Two things the bench found on the way:

- Through a full-range speaker the reference note from G3 up is read an
  octave low by the detector (and by any period detector): playNote adds a
  partial at half the note's frequency ("sub for body", 18 dB under the
  fundamental), so the waveform's period is twice the note's. A phone's
  speaker cannot play it, so through a phone the note is read as itself.
  Learners hear the note's pitch either way.
- Without the trill's 250 ms blank the note's attack would be credited on
  4–5 % of its frames at −20 dB (`qa/mutate.mjs` PD37 holds the blank).

**Device protocol.** Phone on a stand at 30 cm, the learner silent, open the
trill scale and let it sound its reference notes at the phone's default volume,
then at full volume. On the device's remote inspector (Chrome:
`chrome://inspect`; iPhone: Safari Web Inspector), before Start:

```js
const eng = VTApp.getState().practice; const log = []; const on = eng.onFrame;
eng.onFrame = (f) => { log.push({ t: performance.now(), rms: f.rms, hz: f.rawFreq, piano: VTPiano.isSounding(0) }); on && on(f); };
```

After 10 notes: `log.filter(r => r.piano)` gives the piano's RMS at the mic
and how often it was read. Then sing the same notes at a comfortable level and
take their RMS. **Pass:** the piano's level at the mic at least 20 dB under
the sung notes at default volume, and no trill step completed with the learner
silent at full volume. If the piano comes within 10 dB of the voice, the
trill's guard should become VTPiano.isSounding() like the zone's.

## 2. Mic to screen

**Bench:** the reading a frame shows describes the voice 9.5 ms back at the
median (p10 6.1 ms, p90 18.9 ms on Vocadito; it was the frame's middle, 23 ms,
before the newest-period reading), plus the time the analyser and the display
add, which only a device shows.

**Device protocol.** End to end, with a second phone filming at 240 fps:
frame both the app's screen and a clapper (two sticks struck together in
view). Sing a steady note, then strike: the strike is both seen and heard.
Count video frames from the sticks touching to the pitch line's first change
(4.2 ms per frame). 30 strikes per device, in a quiet room. For attribution,
log on the inspector `VTApp.getState().practice.audioCtx.baseLatency`, the
microphone track's `getSettings().latency` where the browser reports it, and
each frame's `pitchAgeMs`.

**Pass:** p50 and p95 reported for each device; p50 under 45 ms and p95
under 90 ms. These are ITU-R BT.1359's lip-sync thresholds for a picture
that trails its sound (detectable from about 45 ms, acceptable to about
90 ms): a broadcast standard, used here as the nearest measured line for a
picture that trails the learner's own voice, not a study of singing feedback.

## 3. Detector time per frame

**Bench** (`CHROMIUM_PATH=… node qa/eval/pitch-cpu.mjs --ref old.js`), 340
frames of synthetic voices, Chromium, on a shared 4-core cloud machine:

| CPU | This branch p50 / p95 | main p50 / p95 |
| --- | --- | --- |
| 1x | 0.40 / 0.60 ms | 0.30 / 0.50 ms |
| 6x throttled | 2.40 / 4.20 ms | 1.90 / 3.20 ms |

The newest-period reading and the subharmonic check cost about a quarter more
time per frame. **Proposed CI budget:** p95 under 8.3 ms at 6x (half a 60 fps
frame, leaving the rest for drawing). It is not a CI gate yet: a hosted
runner's speed has to be timed once before a time limit can be held there
without failing on a slow runner (as `tests/node/mutation-matrix.test.mjs`
does for mutation time).

**Device protocol.** On the inspector, wrap the detector and sing for a
minute:

```js
const d = VTPitchUtils.detectPitch, ts = [];
VTPitchUtils.detectPitch = (...a) => { const t0 = performance.now(); const r = d(...a); ts.push(performance.now() - t0); return r; };
// a minute later
ts.sort((a, b) => a - b); [ts[ts.length >> 1], ts[Math.floor(ts.length * 0.95)]];
```

**Pass:** p95 under 8.3 ms on the low-end Android.
