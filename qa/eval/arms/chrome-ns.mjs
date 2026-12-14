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
 * Under CPU load Chromium's audio path drops or repeats buffers, which moves
 * every later sample by whole buffers (seen: 480 samples from 14 s on).
 * Such a capture would be scored at the wrong moments, so each second of it
 * is matched against the mixture, and a take that slips or matches too
 * little of the mixture (takeFault) is taken again, at most CAPTURE_TRIES
 * times; a recording that fails every take is set aside on both sides of
 * the pairing and counted (takeAll).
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

/** Takes of one recording before the run gives up on it: the longest test recording (38.7 s) slipped on all of five takes in 6 of 32 conditions (amendment 15). */
export const CAPTURE_TRIES = 10;

/**
 * A slip is a lost or repeated buffer: Chromium captures in 10 ms buffers
 * (480 samples at 48 kHz) and the recorder runs in 128-sample render quanta,
 * so a slip moves the capture by a whole number of one or the other.
 */
export const BUFFER_SAMPLES = [128, 480];

const wholeBuffers = (offset, tol) => offset !== 0 && BUFFER_SAMPLES.some((b) => Math.abs(offset - Math.round(offset / b) * b) <= tol && Math.round(offset / b) !== 0);

/**
 * Each 1 s block of the mixture with sound in it, matched within +-50 ms of
 * the aligned capture. Returns { sounding, matched: [{ sec, offset }] }:
 * the count of blocks with sound, and those that match at r >= minR (a
 * block whose noise the suppressor removed can fall under it).
 */
export function blockMatches(x, y, { block = 48000, search = 2400, minR = 0.3 } = {}) {
  const matched = [];
  let sounding = 0;
  for (let s = search; s + block + search <= Math.min(x.length, y.length); s += block) {
    const xb = x.subarray(s, s + block);
    if (Math.sqrt(xb.reduce((e, v) => e + v * v, 0) / block) < 1e-3) continue;
    sounding++;
    const { lag, r } = measureDelay(xb, y.subarray(s - search, s + block + search), 2 * search);
    if (r >= minR) matched.push({ sec: s / 48000, offset: lag - search });
  }
  return { sounding, matched };
}

/**
 * The matched blocks that slipped. A slip moves every later sample alike,
 * by whole buffers: two matched blocks in a row at the same offset (within
 * `tol` samples) that is a whole number of buffers. Other offsets are the
 * suppressor's: on sustained singing its phase changes move a block's best
 * match to a neighbouring pitch period, for several seconds of one held
 * note (seen: 243 samples, every take alike).
 */
function slipsOf(matched, tol) {
  const slipped = (a, b) => wholeBuffers(a.offset, tol) && Math.abs(a.offset - b.offset) <= tol;
  return matched.filter((m, i) => (i > 0 && slipped(m, matched[i - 1])) || (i + 1 < matched.length && slipped(m, matched[i + 1])));
}

/** The seconds of an aligned capture that slipped: [{ sec, offset }] for the blocks of each slip. */
export function captureSlips(x, y, { tol = 2, ...opts } = {}) {
  return slipsOf(blockMatches(x, y, opts).matched, tol);
}

/**
 * The share of a take's sounding seconds that must match the mixture. A
 * take that matches nowhere has no slip to find, so the slip check alone
 * passed it: seen once with suppression off (r 0.03 against a clean file
 * that every other take matched at 0.99 or more) and once with it on (r
 * 0.01). Real suppressed takes of 0 dB mixtures matched 54-100 % of their
 * sounding seconds (amendment 15), so a quarter leaves them twice the room.
 */
export const MIN_MATCHED_SHARE = 0.25;

/** Why an aligned take cannot be scored (too few seconds match the mixture, or it slipped), or null when it can. */
export function takeFault(x, y) {
  const { sounding, matched } = blockMatches(x, y);
  if (matched.length < MIN_MATCHED_SHARE * sounding) return `only ${matched.length} of its ${sounding} sounding seconds match the file, under the ${MIN_MATCHED_SHARE * 100} % a take needs: it is misaligned or broken`;
  const slips = slipsOf(matched, 2);
  return slips.length ? `the capture slipped at ${slips.map((g) => `${g.sec} s by ${g.offset}`).join(", ")}` : null;
}

/** A raw capture aligned to its file and checked: { y, lag, r }, or a throw that names the file and why it cannot be scored (takeAll takes it again). */
export function acceptTake(file, x, y, maxLag) {
  const a = alignCapture(x, y, maxLag);
  const fault = takeFault(x, a.y);
  if (fault) throw new Error(`${file}: ${fault}; taken again, at most ${CAPTURE_TRIES} times`);
  return a;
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
      const a = acceptTake(f.wav, x, y, Math.round(maxLagSec * 48000));
      writeFileSync(f.out, floatWav(a.y, 48000));
      return { lag: a.lag, r: a.r, settings: got.settings, cpuSec, audioSec: x.length / 48000 };
    } finally {
      await browser.close();
    }
  };
  const results = await takeAll(files, one, parallel);
  server.close();
  return results;
}

/**
 * Each file through `take`, `parallel` at a time, in order, each taken
 * again when it throws (a slip, a browser that did not start), up to
 * CAPTURE_TRIES takes. A file that fails every take is returned as
 * { failed, error, tries }: left out of the scores on both sides and
 * counted, so one recording cannot stop an hour of capture.
 */
export async function takeAll(files, take, parallel) {
  const results = new Array(files.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(parallel, files.length) }, async () => {
    while (next < files.length) {
      const k = next++;
      for (let attempt = 1; ; attempt++) {
        try {
          results[k] = { ...(await take(files[k])), tries: attempt };
          break;
        } catch (e) {
          if (attempt >= CAPTURE_TRIES) {
            results[k] = { failed: true, error: e.message, tries: attempt };
            break;
          }
        }
      }
    }
  });
  await Promise.all(lanes);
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
