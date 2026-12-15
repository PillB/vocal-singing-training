#!/usr/bin/env node
/**
 * Famous singers of each voice type, measured: public-domain recordings
 * (1903–1924, Library of Congress National Jukebox and archive.org; manifest
 * qa/eval/historical-singers.v1.json) run through the shipped pitch detector
 * and the finder's own frame rules (js/voice-type.js), so the type ranges
 * are checked against what famous basses, baritones, tenors, contraltos,
 * mezzos and sopranos actually sang, not against figures quoted on fan sites
 * (docs/66 §19 found those unreliable; Herbst 2016 on one famous case).
 *
 * What it can say, and what it cannot (docs/66 §21):
 *
 * - Order and spacing. Each recording's middle (the median of its clear,
 *   voiced frames, which in a solo song or aria is mostly the voice) is set
 *   against the other types': within the men and within the women, does the
 *   middle rise with the type, as the finder's centre anchors do, and by
 *   about as much? `orderTest` counts the pairs in order (Jonckheere's J)
 *   and gives its exact one-sided p over every way to deal the same values
 *   to the types.
 * - The measurement itself, where the part's written range has a source:
 *   the middle 80 % of the sung frames should sit inside it, within the
 *   transfer's speed error.
 * - Not the anchors' absolute notes. These are trained singers in
 *   repertoire written high in their range, and the anchors are untrained
 *   comfortable ranges; transfers of the period carry a speed error of up to
 *   about half a semitone, a key can have been transposed, and the piano or
 *   orchestra is in the recording too. docs/66 §19's rule stands: recorded
 *   singers never set an anchor.
 *
 *   node qa/eval/historical-singers.mjs --data <dir> [--fetch] [--out report.json]
 *
 * --fetch downloads each recording (checked against its SHA-256) and decodes
 * it to mono 22.05 kHz WAV with ffmpeg; <dir> then holds <id>.mp3 and <id>.wav.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readWav, shippedDetector } from "./pitch-benchmark.mjs";
import { framesOf, loadVoiceType } from "./voice-type-replay.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const MANIFEST = path.join(ROOT, "qa/eval/historical-singers.v1.json");

/** The men's and the women's types, low to high, as the finder orders them. */
export const GROUPS = { men: ["bass", "baritone", "tenor"], women: ["contralto", "mezzo", "soprano"] };

/** A speed error the period's transfers can carry, in semitones (±50 cents: CHARM, DAHR, LoC). */
export const SPEED_ST = 0.5;

/** The q-quantile of ascending values (nearest rank below), null when empty. */
function rank(asc, q) {
  return asc.length ? asc[Math.floor(q * (asc.length - 1))] : null;
}

/**
 * What one recording's frames say: seconds of voice, the 10th, 50th and 90th
 * percentiles of its voiced pitch (MIDI), its lowest and highest note held a
 * second (the finder's heldNotes), and its voice over its room.
 */
export function describe(frames, VT) {
  const track = VT.voicedTrack(frames);
  const asc = track.map((p) => p.m).sort((a, b) => a - b);
  const held = VT.heldNotes(track).map((h) => h.m);
  return {
    voicedSec: VT.voicedSeconds(track),
    p10: rank(asc, 0.1),
    p50: rank(asc, 0.5),
    p90: rank(asc, 0.9),
    heldLow: held.length ? Math.min(...held) : null,
    heldHigh: held.length ? Math.max(...held) : null,
    room: VT.voiceOverRoom(frames)
  };
}

/** Jonckheere's J: over every pair of groups in order, the pairs of values that are in order too (ties count half). */
export function jonckheere(groups) {
  let j = 0;
  let max = 0;
  for (let a = 0; a < groups.length; a++) {
    for (let b = a + 1; b < groups.length; b++) {
      for (const x of groups[a]) {
        for (const y of groups[b]) {
          j += x < y ? 1 : x === y ? 0.5 : 0;
          max += 1;
        }
      }
    }
  }
  return { j, max };
}

/** Every way to deal `values` into groups of the given sizes, in order (each a list of lists). */
function deals(values, sizes) {
  if (!sizes.length) return [[]];
  const [n, ...rest] = sizes;
  const out = [];
  const pick = (start, chosen) => {
    if (chosen.length === n) {
      const left = values.filter((_, i) => !chosen.includes(i));
      deals(left, rest).forEach((d) => out.push([chosen.map((i) => values[i]), ...d]));
      return;
    }
    for (let i = start; i < values.length; i++) pick(i + 1, [...chosen, i]);
  };
  pick(0, []);
  return out;
}

/**
 * The order test: J for the groups as measured, and the exact one-sided p,
 * the share of all deals of the same values to groups of the same sizes
 * whose J is at least as large.
 */
export function orderTest(groups) {
  const { j, max } = jonckheere(groups);
  const all = deals(groups.flat(), groups.map((g) => g.length));
  const asLarge = all.filter((d) => jonckheere(d).j >= j).length;
  return { j, max, p: asLarge / all.length, deals: all.length };
}

/** Whether a recording's middle 80 % sits inside the part's written range, give or take the speed error. */
export function insideWritten(d, written, slack = SPEED_ST) {
  if (!written || !Number.isFinite(d.p10) || !Number.isFinite(d.p90)) return null;
  return d.p10 >= written.low - slack && d.p90 <= written.high + slack;
}

/** The middles by group and type, the order test per group, and each group's mean step between adjacent types. */
export function summarize(rows, VT) {
  const out = {};
  for (const [group, types] of Object.entries(GROUPS)) {
    const by = types.map((t) => rows.filter((r) => r.type === t && Number.isFinite(r.p50)).map((r) => r.p50));
    const means = by.map((v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null));
    const anchors = types.map((t) => VT.ANCHORS.center[VT.ORDER.indexOf(t)]);
    out[group] = {
      types,
      middles: by,
      means,
      step: (means[2] - means[0]) / 2,
      anchorStep: (anchors[2] - anchors[0]) / 2,
      aboveAnchors: means.map((m, i) => m - anchors[i]),
      ...orderTest(by)
    };
  }
  return out;
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

async function fetchMissing(manifest, dir) {
  mkdirSync(dir, { recursive: true });
  for (const r of manifest.recordings) {
    const mp3 = path.join(dir, `${r.id}.mp3`);
    if (!existsSync(mp3)) {
      const res = await fetch(r.url);
      if (!res.ok) throw new Error(`${r.id}: HTTP ${res.status}`);
      writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
    }
    if (sha256(mp3) !== r.sha256) throw new Error(`${r.id}: SHA-256 differs from the manifest`);
    const wav = path.join(dir, `${r.id}.wav`);
    if (!existsSync(wav)) execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", "-i", mp3, "-ac", "1", "-ar", "22050", "-c:a", "pcm_s16le", wav]);
  }
}

function parseArgs(argv) {
  const a = { data: null, out: null, fetch: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--data") a.data = argv[++i];
    else if (argv[i] === "--out") a.out = argv[++i];
    else if (argv[i] === "--fetch") a.fetch = true;
  }
  if (!a.data) throw new Error("usage: node qa/eval/historical-singers.mjs --data <dir> [--fetch] [--out report.json]");
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  if (args.fetch) await fetchMissing(manifest, args.data);
  const VT = loadVoiceType();
  const detect = shippedDetector();
  const note = (m) => (Number.isFinite(m) ? VT.noteName(Math.round(m), "en") : "–");
  const rows = manifest.recordings.map((r) => {
    const { x, sr } = readWav(path.join(args.data, `${r.id}.wav`));
    const d = describe(framesOf(x, sr, detect), VT);
    const row = { id: r.id, singer: r.singer, type: r.type, disputed: r.disputed || null, ...d, insideWritten: insideWritten(d, r.writtenRange) };
    const written = r.writtenRange ? `  written ${r.writtenRange.text}: ${row.insideWritten ? "inside" : "OUTSIDE"}` : "";
    console.log(
      `${r.singer.padEnd(26)} ${(r.type || "disputed").padEnd(9)} middle ${note(d.p50).padEnd(4)} (${d.p50.toFixed(1)})  middle 80 % ${note(d.p10)}–${note(d.p90)}  held ${note(d.heldLow)}–${note(d.heldHigh)}  voice ${d.voicedSec.toFixed(0)} s, room ${Number.isFinite(d.room) ? d.room.toFixed(0) : "–"} dB${written}`
    );
    return row;
  });
  const summary = summarize(rows.filter((r) => r.type), VT);
  for (const [group, s] of Object.entries(summary)) {
    const means = s.types.map((t, i) => `${t} ${s.means[i].toFixed(1)}`).join(" < ");
    console.log(`${group}: ${means}; ${s.j} of ${s.max} pairs in order, exact p = ${s.p.toFixed(3)} (${s.deals} deals); step ${s.step.toFixed(1)} ST a type (anchors ${s.anchorStep.toFixed(1)}); above the anchors' centres by ${s.aboveAnchors.map((v) => v.toFixed(1)).join(", ")} ST`);
  }
  if (args.out) writeFileSync(args.out, JSON.stringify({ rows, summary }, null, 1) + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
