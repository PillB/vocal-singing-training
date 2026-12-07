/**
 * The noise benchmark's arms as audio transforms, run from their published
 * packages (docs/eval/noise-arms.v1.json): GTCRN and Speex through the
 * package's own AudioWorklet processors, RNNoise 0.2 through Jitsi's wasm
 * build, AEC3 through webrtcaec3.js with the piano as its reference.
 *
 * The worklet processors run in Node, not in a browser: the processor file
 * is imported as published, with the three globals an AudioWorkletGlobalScope
 * gives it (AudioWorkletProcessor, registerProcessor, sampleRate), and fed
 * 128-sample render quanta, as Chromium's audio thread does. The wasm and
 * the processor's JavaScript are the shipped bytes; only the host differs.
 * `tests/node/noise-arms.test.mjs` checks the shim on known signals, and the
 * plan (section 11) records a parity check against Chromium's
 * OfflineAudioContext on one clip.
 *
 * Every arm runs at 48 kHz (GTCRN accepts 16 or 48 kHz, RNNoise is 48 kHz,
 * AEC3 "basically use 48000"): the mixture is resampled from 44.1 kHz and
 * back, as a phone at 48 kHz would hand the app 48 kHz audio.
 */
import path from "node:path";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resample, fft } from "../noise-mix.mjs";

export const ARM_SR = 48000;
const QUANTUM = 128;

/* ---------- an AudioWorklet processor, hosted in Node ---------- */

let registered = new Map();

/** Make the AudioWorkletGlobalScope names a processor file expects. */
function installWorkletScope(sr) {
  globalThis.sampleRate = sr;
  if (globalThis.AudioWorkletProcessor) return;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.port = { addEventListener() {}, removeEventListener() {}, start() {}, close() {}, postMessage() {} };
    }
  };
  globalThis.registerProcessor = (name, cls) => registered.set(name, cls);
}

/**
 * A processor from a published worklet file: resolves once its wasm is
 * instantiated. `process(x)` runs a mono Float32Array through it in
 * 128-sample quanta and returns the output (same length; the processor's
 * own latency stays in it, for measureDelay to find).
 */
export async function workletProcessor(file, name, wasmFile, { sr = ARM_SR } = {}) {
  installWorkletScope(sr);
  await import(pathToFileURL(file).href);
  const Cls = registered.get(name);
  if (!Cls) throw new Error(`${file} did not register ${name}`);
  const wasmBinary = readFileSync(wasmFile);
  const proc = new Cls({ processorOptions: { wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.length), maxChannels: 1 } });
  for (let i = 0; i < 400 && !proc.processor; i++) await new Promise((r) => setTimeout(r, 5));
  if (!proc.processor) throw new Error(`${name}: wasm did not start`);
  return {
    process(x) {
      const y = new Float32Array(x.length);
      const inq = new Float32Array(QUANTUM);
      const outq = new Float32Array(QUANTUM);
      for (let i = 0; i < x.length; i += QUANTUM) {
        inq.fill(0);
        inq.set(x.subarray(i, Math.min(x.length, i + QUANTUM)));
        outq.fill(0);
        proc.process([[inq]], [[outq]], {});
        y.set(outq.subarray(0, Math.min(QUANTUM, x.length - i)), i);
      }
      return y;
    },
    destroy: () => proc.destroy()
  };
}

/* ---------- RNNoise 0.2 (Jitsi's sync build) ---------- */

/**
 * One wasm module per package and thread, made once: a fresh arm is a fresh
 * state in it (an emscripten module made per recording is never freed, and
 * AEC3's adds a process listener each time).
 */
const modules = new Map();
const moduleOnce = (key, make) => {
  if (!modules.has(key)) modules.set(key, make());
  return modules.get(key);
};

/** RNNoise 0.2 on 480-sample frames at 48 kHz, in the int16 scale it was trained on. */
export async function rnnoise(pkgDir) {
  const m = await moduleOnce(`rnnoise:${pkgDir}`, async () => {
    const { default: create } = await import(pathToFileURL(path.join(pkgDir, "dist", "rnnoise-sync.js")).href);
    const mod = create();
    if (mod.ready) await mod.ready;
    return mod;
  });
  const st = m._rnnoise_create(0);
  const FRAME = 480;
  const pin = m._malloc(FRAME * 4);
  const pout = m._malloc(FRAME * 4);
  return {
    process(x) {
      const y = new Float32Array(x.length);
      for (let i = 0; i < x.length; i += FRAME) {
        const heap = m.HEAPF32;
        for (let k = 0; k < FRAME; k++) heap[pin / 4 + k] = (x[i + k] || 0) * 32768;
        m._rnnoise_process_frame(st, pout, pin);
        for (let k = 0; k < FRAME && i + k < x.length; k++) y[i + k] = m.HEAPF32[pout / 4 + k] / 32768;
      }
      return y;
    },
    destroy() {
      m._free(pin);
      m._free(pout);
      m._rnnoise_destroy(st);
    }
  };
}

/* ---------- AEC3 with a reference ---------- */

/** WebRTC AEC3: the far end (what the app plays) is analysed before each 10 ms of the microphone. */
export async function aec3(pkgDir) {
  const mod = await moduleOnce(`aec3:${pkgDir}`, async () => {
    const { createRequire } = await import("node:module");
    return createRequire(import.meta.url)(path.join(pkgDir, "dist", "webrtcaec3-0.3.0.js"))();
  });
  const aec = new mod.AEC3(ARM_SR, 1, 1);
  const STEP = ARM_SR / 100;
  return {
    process(mic, ref) {
      const y = new Float32Array(mic.length);
      for (let i = 0; i < mic.length; i += STEP) {
        const r = new Float32Array(STEP);
        const c = new Float32Array(STEP);
        r.set(ref.subarray(i, Math.min(ref.length, i + STEP)));
        c.set(mic.subarray(i, Math.min(mic.length, i + STEP)));
        aec.analyze([r]);
        const out = [new Float32Array(aec.processSize([c]))];
        aec.process(out, [c]);
        y.set(out[0].subarray(0, Math.min(out[0].length, mic.length - i)), i);
      }
      return y;
    },
    destroy: () => aec.free()
  };
}

/* ---------- delay and cost ---------- */

/**
 * The lag (samples, 0 to maxLag) at which `y` best matches `x`: the peak of
 * their cross-correlation (by FFT, over the whole signal; y may run longer
 * than x), with its value normalised by the energies of x and of the span of
 * y it matched. An arm's own delay.
 */
export function measureDelay(x, y, maxLag) {
  const len = Math.min(x.length, y.length);
  let n = 1;
  while (n < len + maxLag) n <<= 1;
  const [xr, xi, yr, yi] = [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  xr.set(x.subarray(0, len));
  // y as far as the longest lag reaches: n >= len + maxLag, so no product wraps around
  yr.set(y.subarray(0, Math.min(y.length, len + maxLag)));
  fft(xr, xi);
  fft(yr, yi);
  // conj(X)·Y: its inverse at lag L is sum x[i]·y[i + L]
  for (let k = 0; k < n; k++) {
    const r = xr[k] * yr[k] + xi[k] * yi[k];
    xi[k] = xr[k] * yi[k] - xi[k] * yr[k];
    xr[k] = r;
  }
  fft(xr, xi, true);
  let best = 0;
  for (let lag = 1; lag <= maxLag; lag++) if (xr[lag] > xr[best]) best = lag;
  const energy = (a, from) => a.subarray(from, from + len).reduce((s, v) => s + v * v, 0);
  return { lag: best, r: xr[best] / Math.sqrt(energy(x, 0) * energy(y, best) || 1) };
}

/** `y` advanced by `lag` samples (its delay compensated), zero-padded at the end. */
export function advance(y, lag) {
  const out = new Float32Array(y.length);
  out.set(y.subarray(lag));
  return out;
}

/**
 * An arm as a transform of 44.1 kHz audio: to 48 kHz, through the arm, back.
 * `ref` (AEC3 only) is what the app played. Returns { y, ms } (ms: the
 * arm's own processing time, for the real-time factor).
 */
export function through(arm, x, sr, ref = null) {
  const x48 = resample(x, sr, ARM_SR);
  const r48 = ref ? resample(ref, sr, ARM_SR) : null;
  const t0 = performance.now();
  const y48 = r48 ? arm.process(x48, r48) : arm.process(x48);
  const ms = performance.now() - t0;
  const y = resample(y48, ARM_SR, sr);
  return { y: y.length === x.length ? y : Float32Array.from({ length: x.length }, (_, i) => y[i] || 0), ms };
}

/** A mono 32-bit float WAV file's bytes. */
export function floatWav(x, sr) {
  const b = Buffer.alloc(44 + x.length * 4);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + x.length * 4, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(3, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(32, 34);
  b.write("data", 36);
  b.writeUInt32LE(x.length * 4, 40);
  for (let i = 0; i < x.length; i++) b.writeFloatLE(x[i], 44 + i * 4);
  return b;
}
