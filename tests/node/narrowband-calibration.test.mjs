// The narrowband probe's thresholds (js/noise-guard.js BAND) sit inside the
// gap measured on all 40 Vocadito excerpts (qa/eval/narrowband-probe.mjs,
// whose result is docs/eval/narrowband-vocadito.json; the audio is not in the
// repository). A threshold moved out of that gap, or a probe changed without
// measuring it again, turns this red: the JSON records the settings it was
// measured with.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { BAND } = require("../../js/noise-guard.js");
const result = JSON.parse(readFileSync(new URL("../../docs/eval/narrowband-vocadito.json", import.meta.url), "utf8"));
const tracks = Object.entries(result.tracks);
/** dB kept between a threshold and the nearest excerpt on either side. */
const MARGIN = 3;

test("the measurement is of the probe as it ships: same bands, thresholds and frame counts, all 40 excerpts", () => {
  assert.equal(tracks.length, 40);
  assert.deepEqual(result.band, JSON.parse(JSON.stringify(BAND)));
});

test("every full-band excerpt reads full and keeps its readings; every 8 kHz path, either resampler, reads narrow and gives none", () => {
  for (const [id, r] of tracks) {
    assert.equal(r.full.firstVerdict, "full", `${id} full band, first verdict`);
    assert.equal(r.full.verdict, "full", `${id} full band`);
    assert.ok(r.full.bright > 0, `${id}: full band keeps its brightness readings`);
    for (const p of ["narrow", "narrowLinear"]) {
      assert.equal(r[p].firstVerdict, "narrow", `${id} ${p}, first verdict`);
      assert.equal(r[p].verdict, "narrow", `${id} ${p}`);
      assert.equal(r[p].bright + r[p].formant, 0, `${id} ${p}: no brightness or vowel read from a call microphone`);
    }
  }
});

test(`the thresholds sit at least ${MARGIN} dB inside the measured gap`, () => {
  const ratios = (p) => tracks.flatMap(([, r]) => [r[p].ratioDb, r[p].firstRatioDb]);
  const notches = (p) => tracks.flatMap(([, r]) => [r[p].notchDb, r[p].firstNotchDb]);
  assert.ok(Math.min(...ratios("full")) >= BAND.narrowDb + MARGIN, `full band's quietest top band ${Math.min(...ratios("full"))} dB`);
  assert.ok(Math.max(...ratios("narrow")) <= BAND.narrowDb - MARGIN, `the good resampler's loudest ${Math.max(...ratios("narrow"))} dB`);
  assert.ok(Math.min(...notches("full")) >= BAND.notchDb + MARGIN, `full band's deepest notch ${Math.min(...notches("full"))} dB`);
  assert.ok(Math.max(...notches("narrowLinear")) <= BAND.notchDb - MARGIN, `linear interpolation's shallowest notch ${Math.max(...notches("narrowLinear"))} dB`);
  // A wideband headset (16 kHz) reaches 7 kHz: it is not narrow, and is not told it is
  for (const [id, r] of tracks) assert.equal(r.wide.verdict, "full", `${id} wideband`);
});
