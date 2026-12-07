#!/usr/bin/env node
/**
 * The pitch detector's main-thread time per frame in Chromium, at full speed
 * and with the CPU throttled 6x (Chrome DevTools' "low-end mobile" preset),
 * on the frames the engine reads from synthetic voices (tests/helpers/pitch-sim.js:
 * a man, a woman and a child, open and close vowels, with vibrato).
 *
 *   node qa/eval/pitch-cpu.mjs                       # this checkout's detector
 *   CHROMIUM_PATH=/path/to/chrome node qa/eval/pitch-cpu.mjs   # another Chromium
 *   node qa/eval/pitch-cpu.mjs --ref old.js          # and another version beside it
 *                                                    # (git show main:js/pitch-visualizer.js > old.js)
 *
 * Throttling scales the time the renderer's CPU work takes; it is a stand-in
 * for a low-end phone, not a measurement of one. The phones themselves, and the
 * time from the microphone to the screen, are docs/eval/PITCH-DEVICE-PLAN.md.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const Sim = require("../../tests/helpers/pitch-sim.js");

/** A 60 fps frame's time, and the share of it the detector may take at 6x: the rest is drawing and the app. */
export const FRAME_MS = 1000 / 60;
export const BUDGET_6X_P95_MS = FRAME_MS / 2;

/** The engine's frames of the voices, at 48 kHz. */
export function voiceFrames(sr = 48000) {
  const out = [];
  for (const [voice, f0] of [["male", 98], ["male", 165], ["female", 262], ["female", 440], ["child", 660]]) {
    for (const vowel of ["a", "i"]) {
      const sig = Sim.render({ kind: "vowel", voice, vowel, f0, sec: 0.6, vibCents: 50 }, sr);
      for (const f of Sim.frames(sig, sr)) out.push(Array.from(f.buf));
    }
  }
  return out;
}

function parseArgs(argv) {
  const a = { ref: null, rates: [1, 6], reps: 3 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--ref") a.ref = argv[++i];
    else if (argv[i] === "--reps") a.reps = Number(argv[++i]);
  }
  return a;
}

/** Per-frame times (ms) of `src`'s detectPitch over `frames` in a fresh page, at CPU throttling `rate`. */
async function timeIn(browser, src, frames, rate, reps) {
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await page.addScriptTag({ content: src });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  const times = await page.evaluate(
    ({ frames, reps }) => {
      const detect = window.VTPitchUtils.detectPitch;
      const bufs = frames.map((f) => Float32Array.from(f));
      const meta = { ageSec: null };
      for (const b of bufs.slice(0, 20)) detect(b, 48000, meta); // warm the JIT
      const t = [];
      for (let r = 0; r < reps; r++) {
        for (const b of bufs) {
          const t0 = performance.now();
          detect(b, 48000, meta);
          t.push(performance.now() - t0);
        }
      }
      return t;
    },
    { frames, reps }
  );
  await page.close();
  return times;
}

const q = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { chromium } = require("playwright");
  // CHROMIUM_PATH: a Chromium other than the one this Playwright version installs
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const frames = voiceFrames();
  const versions = [["this checkout", readFileSync(path.join(ROOT, "js/pitch-visualizer.js"), "utf8")]];
  if (args.ref) versions.push([args.ref, readFileSync(args.ref, "utf8")]);
  console.log(`${frames.length} frames x ${args.reps}, Chromium ${browser.version()}`);
  for (const rate of args.rates) {
    for (const [name, src] of versions) {
      const t = (await timeIn(browser, src, frames, rate, args.reps)).sort((a, b) => a - b);
      console.log(`  ${rate}x CPU, ${name}: p50 ${q(t, 0.5).toFixed(2)} ms, p95 ${q(t, 0.95).toFixed(2)} ms, max ${t[t.length - 1].toFixed(2)} ms per frame`);
    }
  }
  console.log(`  budget at 6x: p95 under ${BUDGET_6X_P95_MS.toFixed(1)} ms (half a 60 fps frame)`);
  await browser.close();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
