/**
 * Chrome's own noise suppression as an arm, measured in Chromium itself
 * (docs/eval/NOISE-BENCHMARK-PLAN.md section 7): each mixture is played as
 * Chromium's fake capture device (--use-file-for-fake-audio-capture, no
 * loop), read with getUserMedia { noiseSuppression: true, echoCancellation:
 * false, autoGainControl: false } and recorded by an AudioWorklet at 48 kHz.
 * Capture is real time, so several browsers run at once.
 *
 * The capture starts at an unknown moment of the file, a little before or
 * after its first sample: it is aligned to the mixture by cross-correlation
 * (the lag is kept; a negative one means the capture missed the file's first
 * samples), then cut to the mixture's length. The same clean files captured
 * with noiseSuppression false give the baseline lag; the difference is the
 * suppressor's own delay.
 *
 * Under CPU load Chromium's audio path drops or repeats 10 ms buffers, which
 * moves every later sample (seen: 480 samples from 14 s on). Such a capture
 * would be scored at the wrong moments, so each second of it is checked
 * against the mixture at the global lag and a capture that slips is taken
 * again (captureSlips, at most CAPTURE_TRIES times).
 */
import http from "node:http";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { readWav } from "../pitch-benchmark.mjs";
import { measureDelay, floatWav } from "./runtime.mjs";

const PAGE = `<script>
async function capture(ns, sec) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: ns, echoCancellation: false, autoGainControl: false } });
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.audioWorklet.addModule("/rec.js");
  const node = new AudioWorkletNode(ctx, "rec");
  const chunks = [];
  node.port.onmessage = (e) => chunks.push(e.data);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  ctx.createMediaStreamSource(stream).connect(node);
  node.connect(mute);
  mute.connect(ctx.destination);
  await new Promise((r) => setTimeout(r, sec * 1000));
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  let bin = "";
  const u8 = new Uint8Array(out.buffer);
  for (let i = 0; i < u8.length; i += 32768) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
  return { b64: btoa(bin), settings: stream.getAudioTracks()[0].getSettings() };
}
</script>`;
const REC = `class R extends AudioWorkletProcessor { process(i) { if (i[0] && i[0][0]) this.port.postMessage(i[0][0].slice()); return true; } } registerProcessor("rec", R);`;

/** A mono 16-bit PCM WAV (Chromium's fake capture reads PCM), and the gain applied to keep it from clipping. */
export function pcm16Wav(x, sr) {
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const gain = peak > 0.98 ? 0.98 / peak : 1;
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * gain * 32767))), 44 + i * 2);
  return { bytes: b, gain };
}

/** How far before the file's first sample a capture may have started (the head it missed stays silent). */
export const EARLY_SAMPLES = 4800;

/**
 * The capture aligned to the mixture: the lag of best match from
 * -EARLY_SAMPLES to `maxLag`, then the mixture's length from there.
 */
export function alignCapture(x, y, maxLag) {
  const padded = new Float32Array(EARLY_SAMPLES + y.length);
  padded.set(y, EARLY_SAMPLES);
  const { lag, r } = measureDelay(x, padded, maxLag + EARLY_SAMPLES);
  const out = new Float32Array(x.length);
  out.set(padded.subarray(lag, lag + x.length));
  return { y: out, lag: lag - EARLY_SAMPLES, r };
}

/** Takes of one recording before the run gives up on it. */
export const CAPTURE_TRIES = 5;

/** A slip moves the capture by whole 10 ms buffers; less than this (0.5 ms) is the suppressor's own phase, not a slip. */
export const SLIP_MIN_SAMPLES = 24;

/**
 * The seconds of an aligned capture that sit at another lag than the whole.
 * Each 1 s block of the mixture with sound in it is matched within +-50 ms
 * (blocks that match at r < 0.3, such as noise the suppressor removed, are
 * left out). A dropped or repeated buffer moves every later sample by the
 * same amount, so a slip is two matched blocks in a row at the same offset
 * (within 2 samples) of 0.5 ms or more. A single block a pitch period off is
 * not one: on sustained singing a suppressor's phase changes can move a
 * block's best match to a neighbouring period, and the next block does not
 * follow it. Returns [{ sec, offset }] for the blocks of each slip.
 */
export function captureSlips(x, y, { block = 48000, search = 2400, minR = 0.3, tol = 2 } = {}) {
  const matched = [];
  for (let s = search; s + block + search <= Math.min(x.length, y.length); s += block) {
    const xb = x.subarray(s, s + block);
    if (Math.sqrt(xb.reduce((e, v) => e + v * v, 0) / block) < 1e-3) continue;
    const { lag, r } = measureDelay(xb, y.subarray(s - search, s + block + search), 2 * search);
    if (r >= minR) matched.push({ sec: s / 48000, offset: lag - search });
  }
  const slipped = (a, b) => Math.abs(a.offset) >= SLIP_MIN_SAMPLES && Math.abs(a.offset - b.offset) <= tol;
  return matched.filter((m, i) => (i > 0 && slipped(m, matched[i - 1])) || (i + 1 < matched.length && slipped(m, matched[i + 1])));
}

/**
 * Capture every file through Chromium, `parallel` browsers at a time.
 * files: [{ wav (16-bit, 48 kHz), out (float WAV written here) }]. Resolves
 * to [{ lag, r, settings }] in the same order.
 */
export async function captureAll(files, { ns = true, parallel = 8, maxLagSec = 1.5 } = {}) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const server = http.createServer((q, res) => {
    res.setHeader("content-type", q.url === "/rec.js" ? "text/javascript" : "text/html");
    res.end(q.url === "/rec.js" ? REC : PAGE);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const results = new Array(files.length);
  let next = 0;
  const one = async (f) => {
    const x = readWav(f.wav).x;
    // CHROMIUM_PATH: a Chromium other than the one this Playwright downloads (as qa/eval/pitch-cpu.mjs).
    const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${f.wav}%noloop`, "--autoplay-policy=no-user-gesture-required"] });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const cpu0 = chromiumCpuSec();
      const got = await page.evaluate(([n, sec]) => capture(n, sec), [ns, x.length / 48000 + maxLagSec + 0.5]);
      const cpuSec = chromiumCpuSec() - cpu0;
      const buf = Buffer.from(got.b64, "base64");
      const y = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
      const a = alignCapture(x, y, Math.round(maxLagSec * 48000));
      const slips = captureSlips(x, a.y);
      if (slips.length) throw Object.assign(new Error(`${f.wav}: the capture slipped at ${slips.map((g) => `${g.sec} s by ${g.offset}`).join(", ")}`), { slips });
      writeFileSync(f.out, floatWav(a.y, 48000));
      return { lag: a.lag, r: a.r, settings: got.settings, cpuSec, audioSec: x.length / 48000 };
    } finally {
      await browser.close();
    }
  };
  const lanes = Array.from({ length: Math.min(parallel, files.length) }, async () => {
    while (next < files.length) {
      const k = next++;
      for (let attempt = 1; ; attempt++) {
        try {
          results[k] = { ...(await one(files[k])), tries: attempt };
          break;
        } catch (e) {
          if (attempt >= CAPTURE_TRIES) throw new Error(`${e.message} (${attempt} takes; run fewer browsers at once)`);
        }
      }
    }
  });
  await Promise.all(lanes);
  server.close();
  return results;
}

/** CPU seconds used so far by every running Chromium process (to cost the suppressor: NS on minus NS off). */
export function chromiumCpuSec() {
  let ticks = 0;
  for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const comm = stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")"));
      if (!/chrom|headless_shell/i.test(comm)) continue;
      const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      ticks += Number(f[11]) + Number(f[12]);
    } catch {
      // the process ended between listing and reading
    }
  }
  return ticks / 100;
}
