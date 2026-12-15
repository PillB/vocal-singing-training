/**
 * Honest microphone scoring in a real room (critic gaps 5 and 8; noise plan
 * steps 1 and 4; docs/75-MIC-HONESTY-IN-NOISE.md).
 *
 * 1. The piano in the microphone. The app asks the browser for no echo
 *    cancellation (it changes pitch and loudness), so a loop played through
 *    a speaker reaches the microphone, and the pitch read there is the very
 *    note the loop asks for: a learner who sang nothing had notes landed.
 *    Before the first loop of an exercise the app plays the loop's first
 *    note (or chord) for one second, held at the loop's own level, while
 *    the learner stays silent (check). The microphone either names that
 *    note, or hears the piano within 6 dB of the level at which the pitch
 *    detector starts naming notes ("bleed"), or neither ("clear").
 *    Until a check passes, a frame earns pitch credit only when no piano
 *    note (or its 0.3 s tail) can be in it (creditable), and the loop plays
 *    in turns: the piano, then as long a silence for the learner (js/piano.js
 *    playProgression `turns`). That covers a failed check, one the learner's
 *    voice made unsure, and none at all. A whole loop is never gated on "the
 *    piano is sounding": that is true from its first note to its last and
 *    would switch every loop mode off.
 *    A check is redone after an audio device change, a microphone
 *    sensitivity raised past the check's headroom, or a new exercise.
 *    The level a learner sets on the phone cannot be read by a page: a
 *    volume raised after a passed check goes unseen (the setup guide asks
 *    for half volume or less).
 *
 * 2. Narrowband input. A Bluetooth headset's call microphone (8 kHz, a
 *    300-3400 Hz band) reaches the page resampled to the context's 44.1 or
 *    48 kHz, so the sample rate cannot tell it apart, and the brightness
 *    (2-4 kHz) and vowel (formants up to 4.8 kHz) readings of the resonance
 *    exercises are then made from a band that is not there. Its signal can,
 *    two ways. A good resampler leaves almost nothing at 4.5-7 kHz, where a
 *    full-band microphone always has a voice's upper harmonics and its own
 *    hiss. A crude one (linear interpolation) mirrors 1-3.4 kHz up into
 *    4.6-7 kHz, but whatever the resampler, the codec's band edge leaves a
 *    notch around 4 kHz (3.6-4.4 kHz far under what lies above it), where a
 *    voice's spectrum is smooth. NarrowbandProbe measures both over the
 *    voiced frames of a take.
 *
 * Works in a page (window.VTNoiseGuard) and in Node (module.exports).
 */
(function (root) {
  "use strict";

  /** A piano note's release and a small room's reverberation, after the note's own end. */
  const TAIL_SEC = 0.3;
  /** detectPitch's silence gate (js/pitch-visualizer.js), on the analyser's samples, after the MIC gain. */
  const FLOOR_RMS = 0.01;
  const CHECK = Object.freeze({
    /** Room before the note, the note, and its tail, in seconds. */
    baseSec: 0.35,
    noteSec: 1,
    tailSec: 0.35,
    /** The first 100 ms of the note are left out: the sound's trip to the microphone. */
    skipSec: 0.1,
    /** More than this share of the note's frames naming one of its notes is bleed. */
    maxShare: 0.02,
    /** The piano within this many dB of FLOOR_RMS is bleed: another step of sensitivity or a louder chord crosses it. */
    marginDb: 6,
    /** Fewer frames than this (a hidden tab, a stalled clock) and nothing is concluded. */
    minFrames: 12,
    /** The room before the note has a voice in it on this share of frames: the learner was not silent. */
    maxBaseVoiced: 0.3
  });

  const finite = (x) => typeof x === "number" && Number.isFinite(x);

  /** Cents from MIDI note `midi` to `hz`, folded into ±600 (an octave away is the same note). */
  function foldedCents(hz, midi) {
    const c = (69 + 12 * Math.log2(hz / 440) - midi) * 100;
    return ((((c + 600) % 1200) + 1200) % 1200) - 600;
  }

  function quantile(xs, q) {
    if (!xs.length) return 0;
    const s = xs.slice().sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))];
  }

  /**
   * The verdict of one check, from its frames: `base` the room before the
   * note, `note` the note and its tail ({ rms, hz }: the frame's level after
   * the MIC gain and the pitch the detector named, or 0), `targets` the
   * MIDI notes played. "bleed" when the detector named one of them on more
   * than 2 % of the note's frames, or when the piano's own level (the loud
   * end of the note's frames, the room's level taken out) comes within
   * marginDb of the detector's floor; "clear" otherwise; "unsure" when there
   * were too few frames or the room had a voice in it.
   * @returns {{ verdict: "clear"|"bleed"|"unsure", why?: string, share?: number, headroomDb?: number, pianoRms?: number }}
   */
  function judgeBleed({ base = [], note = [], targets = [], floorRms = FLOOR_RMS, marginDb = CHECK.marginDb } = {}) {
    if (note.length < CHECK.minFrames || !targets.length) return { verdict: "unsure", why: "frames" };
    const voicedBase = base.filter((f) => f.hz > 0).length / Math.max(1, base.length);
    if (base.length >= 4 && voicedBase > CHECK.maxBaseVoiced) return { verdict: "unsure", why: "voice" };
    const named = note.filter((f) => f.hz > 0 && targets.some((m) => Math.abs(foldedCents(f.hz, m)) <= 50)).length;
    const share = named / note.length;
    const roomE = quantile(base.map((f) => f.rms * f.rms), 0.5);
    const noteE = quantile(note.map((f) => f.rms * f.rms), 0.9);
    const pianoRms = Math.sqrt(Math.max(0, noteE - roomE));
    const headroomDb = pianoRms > 0 ? 20 * Math.log10(floorRms / pianoRms) : Infinity;
    const bleed = share > CHECK.maxShare || headroomDb < marginDb;
    return { verdict: bleed ? "bleed" : "clear", share, headroomDb, pianoRms };
  }

  /* —— The check's state, shared by the app and the modes —— */

  const STATUSES = ["unchecked", "checking", "clear", "bleed"];

  function createBleedGuard(env = {}) {
    const now = env.now || (() => (root.performance ? root.performance.now() : Date.now()));
    const wait = env.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const listeners = new Set();
    const g = {
      /** "unchecked", "checking", "clear" (the microphone does not hear the piano) or "bleed". */
      status: "unchecked",
      /** The last check's verdict (judgeBleed), with the MIC gain it was made at. */
      result: null,
      /** Why the status last went back to "unchecked": "device", "gain", "exercise", "stopped", "retry", "unsure". */
      reason: "",
      _rec: null,
      _token: 0,
      on(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      _set(status, reason = "") {
        if (!STATUSES.includes(status)) throw new Error(`bleed guard: unknown status ${status}`);
        g.status = status;
        if (reason) g.reason = reason;
        listeners.forEach((fn) => {
          try {
            fn(g.status, g);
          } catch {
            /* a listener's error is its own */
          }
        });
      },
      /**
       * Whether a frame analysed now may earn pitch credit: after a passed
       * check always; otherwise only when no piano note, nor its tail, can
       * be in it. Never during a check.
       */
      creditable(piano) {
        if (g.status === "checking") return false;
        if (g.status === "clear") return true;
        return !(piano && typeof piano.soundsNow === "function" && piano.soundsNow(TAIL_SEC));
      },
      /**
       * Whether a loop under a live microphone plays in turns: always, unless
       * a check passed. A failed check, one the learner's voice made unsure,
       * or none (no piano context) all leave the room unknown, and a loop
       * that sounds through the learner's turn is then never creditable.
       */
      wantsTurns() {
        return g.status !== "clear";
      },
      /** Forget the check (a check in progress is abandoned). */
      reset(reason) {
        g._token += 1;
        g._rec = null;
        g.result = null;
        g._set("unchecked", reason || "reset");
      },
      /**
       * The MIC slider moved to `gain`: a check that passed with less
       * headroom than the gain added is no longer valid.
       */
      gainChanged(gain) {
        const r = g.result;
        if (g.status !== "clear" || !r || !finite(r.gain) || !finite(gain) || gain <= r.gain) return;
        const addedDb = 20 * Math.log10(gain / r.gain);
        if (!finite(r.headroomDb) || r.headroomDb - addedDb < CHECK.marginDb) g.reset("gain");
      },
      /** Every analysed frame of the take; only a check in progress keeps them. */
      feed(frame) {
        const rec = g._rec;
        if (!rec || !frame) return;
        const t = now();
        const sample = { rms: finite(frame.rms) ? frame.rms : 0, hz: frame.rawFreq > 0 ? frame.rawFreq : 0 };
        if (t < rec.noteAt) rec.base.push(sample);
        else if (t >= rec.noteAt + CHECK.skipSec * 1000 && t <= rec.endAt) rec.note.push(sample);
      },
      /**
       * Play `freqs` (the loop's first note, or its chord) held for one
       * second at `velocity` on `piano`, after a moment of the room, and
       * judge what the microphone heard. `gain` is the MIC gain now.
       * Resolves with the verdict, or null when reset() came first, or when
       * `cut()` says the piano was stopped meanwhile: a note cut short heard
       * nothing, and would pass the room as clear.
       */
      async check({ piano, freqs, velocity = 0.55, gain = null, cut = null } = {}) {
        const token = ++g._token;
        const ctx = piano && piano.ctx;
        const list = (freqs || []).filter((f) => f > 0);
        if (!ctx || !list.length || typeof piano.playNote !== "function") {
          g._set("unchecked", "unsure");
          return null;
        }
        const t0 = now();
        const rec = { base: [], note: [], noteAt: t0 + CHECK.baseSec * 1000, endAt: t0 + (CHECK.baseSec + CHECK.noteSec + CHECK.tailSec) * 1000 };
        g._rec = rec;
        g._set("checking");
        const when = ctx.currentTime + CHECK.baseSec;
        list.forEach((f, i) => piano.playNote(f, when + i * 0.012, CHECK.noteSec, velocity, true, 0));
        await wait(rec.endAt - t0 + 30);
        if (token !== g._token) return null;
        g._rec = null;
        if (cut && cut()) {
          g.result = null;
          g._set("unchecked", "stopped");
          return null;
        }
        const targets = list.map((f) => 69 + 12 * Math.log2(f / 440));
        const res = Object.assign(judgeBleed({ base: rec.base, note: rec.note, targets }), { gain, frames: rec.note.length });
        g.result = res;
        if (res.verdict === "unsure") g._set("unchecked", "unsure");
        else g._set(res.verdict);
        return res;
      }
    };
    return g;
  }

  /* —— Narrowband input —— */

  const BAND = Object.freeze({
    lo: [300, 4000],
    /** Just under a call microphone's 3.4 kHz edge, inside its band. */
    edge: [2000, 3400],
    gap: [3600, 4400],
    hi: [4500, 7000],
    /**
     * A frame tells the band only if it has sound just under the call
     * microphone's edge: 2-3.4 kHz at least this many dB against 0.3-4 kHz.
     * A hum, a pure tone or a demo voice heard through a speaker has none
     * there, and its empty top says nothing about the microphone (#67's
     * lessons hum an M and play a steady tone into the microphone; both
     * were called narrowband). Of the voiced frames the probe examines in
     * the 40 Vocadito excerpts this keeps 99.2 %, and at least 127 in each
     * (qa/eval/narrowband-probe.mjs fullKeptShare, fullMinFrames).
     */
    reachDb: -45,
    /**
     * Below this many dB of 4.5-7 kHz energy against 2-3.4 kHz (over the
     * frames that reach it), the input is narrowband. Measured against the
     * band just under the edge, not the whole voice, so a darker sound
     * (a hum, a closed vowel) does not read as a cut one. On all 40 Vocadito
     * excerpts (phone and other consumer microphones, 29 singers;
     * qa/eval/narrowband-probe.mjs, docs/eval/narrowband-vocadito.json), at
     * the first verdict and over each whole excerpt: full band -21.2 dB at
     * its lowest (a 16 kHz wideband headset the same), the same audio
     * through an 8 kHz call path and a good resampler -77.7 at its highest.
     * Kept 29 dB from the full band: the probe must never take a phone's
     * own microphone for a call one.
     */
    narrowDb: -50,
    /**
     * Below this many dB of 3.6-4.4 kHz energy against 4.5-7 kHz, a notch at
     * the codec's band edge with energy above it: an 8 kHz path brought up by
     * linear interpolation. Same 40 excerpts: full band −8.4 dB at its
     * deepest (wideband −8.2), that path −16.3 dB at its shallowest; the
     * threshold sits in the middle.
     */
    notchDb: -12.5,
    /** Voiced frames before a verdict: about a second of voice. */
    minFrames: 40,
    /** Frames a verdict rests on at most: after them the probe stops spending an FFT a frame. */
    maxFrames: 400,
    /** Every other voiced frame: consecutive frames overlap by most of their samples. */
    every: 2
  });

  const fftCache = new Map();
  function fftTables(n) {
    if (fftCache.has(n)) return fftCache.get(n);
    const rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    const win = new Float64Array(n);
    for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    const T = { rev, win, re: new Float64Array(n), im: new Float64Array(n) };
    fftCache.set(n, T);
    return T;
  }

  /** Power per bin (Hann window) of the largest power-of-two tail of `buf`, up to 4096 samples. */
  function powerSpectrum(buf) {
    let n = 1;
    while (n * 2 <= Math.min(4096, buf.length)) n *= 2;
    const off = buf.length - n;
    const { rev, win, re, im } = fftTables(n);
    for (let i = 0; i < n; i++) {
      re[rev[i]] = buf[off + i] * win[i];
      im[rev[i]] = 0;
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2;
      const ang = (-2 * Math.PI) / size;
      for (let s = 0; s < n; s += size) {
        for (let k = 0; k < half; k++) {
          const wr = Math.cos(ang * k);
          const wi = Math.sin(ang * k);
          const a = s + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
    const pow = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) pow[k] = re[k] * re[k] + im[k] * im[k];
    return { pow, n };
  }

  function bandEnergy(spec, sr, [lo, hi]) {
    const hz = sr / spec.n;
    const a = Math.max(1, Math.ceil(lo / hz));
    const b = Math.min(spec.pow.length - 1, Math.floor(hi / hz));
    let e = 0;
    for (let k = a; k <= b; k++) e += spec.pow[k];
    return e;
  }

  /**
   * Over the voiced frames of a take: "narrow" (a call microphone), "full",
   * or null until about a second of voice with sound under 3.4 kHz's edge
   * has been heard (a learner who only hums leaves it null). A context under
   * 14 kHz cannot show 4.5-7 kHz at all and is narrow by its rate.
   */
  class NarrowbandProbe {
    constructor() {
      this.reset();
    }
    reset() {
      this.edge = 0;
      this.gap = 0;
      this.hi = 0;
      this.frames = 0;
      this._seen = 0;
      this.sr = 0;
    }
    /**
     * One analysed frame. Only voiced ones count (frame.sounding with a
     * pitch), and of those only the ones with sound under the edge (reachDb).
     */
    feed(frame) {
      if (!frame || !frame.buf || !frame.sampleRate || !(frame.sounding && frame.rawFreq)) return;
      if (frame.manualSound) return;
      this.sr = frame.sampleRate;
      if (this.sr < 2 * BAND.hi[1] || this.frames >= BAND.maxFrames) return;
      this._seen += 1;
      if (this._seen % BAND.every) return;
      const spec = powerSpectrum(frame.buf);
      const edge = bandEnergy(spec, this.sr, BAND.edge);
      const lo = bandEnergy(spec, this.sr, BAND.lo);
      if (!(lo > 0) || 10 * Math.log10(Math.max(edge, 1e-30) / lo) < BAND.reachDb) return;
      this.edge += edge;
      this.gap += bandEnergy(spec, this.sr, BAND.gap);
      this.hi += bandEnergy(spec, this.sr, BAND.hi);
      this.frames += 1;
    }
    /** 4.5-7 kHz against 2-3.4 kHz over the frames so far, in dB (null before any). */
    get ratioDb() {
      if (!this.frames || this.edge <= 0) return null;
      return 10 * Math.log10(Math.max(this.hi, 1e-30) / this.edge);
    }
    /** 3.6-4.4 kHz against 4.5-7 kHz, in dB: deep at a codec's band edge (null before any). */
    get notchDb() {
      if (!this.frames || this.hi <= 0) return null;
      return 10 * Math.log10(Math.max(this.gap, 1e-30) / this.hi);
    }
    get verdict() {
      if (this.sr && this.sr < 2 * BAND.hi[1]) return "narrow";
      if (this.frames < BAND.minFrames || this.ratioDb == null) return null;
      const notch = this.notchDb;
      return this.ratioDb < BAND.narrowDb || (notch != null && notch < BAND.notchDb) ? "narrow" : "full";
    }
  }

  const api = {
    TAIL_SEC,
    FLOOR_RMS,
    CHECK,
    BAND,
    judgeBleed,
    foldedCents,
    createBleedGuard,
    NarrowbandProbe,
    powerSpectrum,
    bandEnergy
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root && typeof root === "object" && root.document !== undefined) {
    const guard = createBleedGuard();
    /**
     * `input.band`: the band of the microphone in use, as the app's probe
     * last heard it ("narrow", "full" or null), read by the resonance
     * readings (js/scenes/resonance.js) without each mode passing it on.
     */
    root.VTNoiseGuard = Object.assign({}, api, { bleed: guard, input: { band: null } });
    // Earphones in or out, a headset connected: the check no longer says anything about the new route
    try {
      root.navigator?.mediaDevices?.addEventListener?.("devicechange", () => {
        root.VTNoiseGuard.input.band = null;
        if (guard.status !== "unchecked") guard.reset("device");
      });
    } catch {
      /* no device events: the check is redone per exercise */
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
