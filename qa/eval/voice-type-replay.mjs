#!/usr/bin/env node
/**
 * Voice-type replay on real singers: every VocalSet singer's recordings go
 * through the shipped pitch detector (VTPitchUtils.detectPitch through the
 * practice engine's gate, as qa/eval/pitch-benchmark.mjs runs it) and the
 * finder's own measuring and naming code (js/voice-type.js measure and
 * classify), and the names it shows are compared with the voice type the
 * dataset gives each singer.
 *
 * Data: VocalSet (Wilkins, Seetharaman, Wahl & Pardo 2018, ISMIR; CC BY 4.0;
 * zenodo.org/records/1442513). 20 professional singers; the archive's
 * readme-anon.txt names each one's voice type (f1 soprano ... m11 tenor).
 * Not committed: qa/eval/vocalset-voice-type.v1.json pins every file used by
 * SHA-256, and `--fetch` reads only those members out of the 6 GB zip with
 * HTTP byte ranges.
 *
 * What it can and cannot say. The singers sang a written sheet
 * (DataSetVocalises.pdf): arpeggios and scales on C and F, long tones on C4,
 * C5 and G5, and three songs, each in its written key, an octave down for the
 * men. So the lowest and highest notes they sang are the sheet's, not their
 * own limits, and a song's centre is the sheet's key, not a key they chose.
 * Those cues tell the men from the women and almost nothing else here. The
 * speaking excerpt ("Row, row, row your boat", spoken in rhythm) is their own
 * voice. The report therefore gives, per singer, what each cue measured, and
 * scores the finder twice: on every cue as measured, and on the speaking
 * pitch and the sex the sheet's octave reveals. It is a check that the
 * measuring code reads real, trained voices sensibly and that the anchors are
 * in the right region, not an accuracy figure for untrained people on phones
 * (docs/66 §15 is that study).
 *
 *   node qa/eval/voice-type-replay.mjs --data <dir> [--fetch] [--out report.json]
 *
 * <dir> holds data_by_singer/... as in the zip.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { readWav, shippedDetector, frameSize } from "./pitch-benchmark.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const MANIFEST = path.join(ROOT, "qa/eval/vocalset-voice-type.v1.json");

/** The finder's voice-type module, loaded as the page loads it. */
export function loadVoiceType() {
  const win = {};
  runInNewContext(readFileSync(path.join(ROOT, "js/voice-type.js"), "utf8"), { window: win, Math, Number, Array, Object, JSON });
  return win.VTVoiceType;
}

/** Frames as the finder records them ({t, hz, conf}), the engine reading every 1/fps s. */
export function framesOf(x, sr, detect, fps = 30) {
  const N = frameSize(sr);
  const frame = new Float32Array(N);
  const hop = Math.round(sr / fps);
  const out = [];
  for (let end = N; end <= x.length; end += hop) {
    frame.set(x.subarray(end - N, end));
    const hz = detect(frame, sr);
    out.push({ t: end / sr, hz: Number.isFinite(hz) && hz > 0 ? hz : null, conf: Number.isFinite(hz) && hz > 0 ? 0.7 : 0 });
  }
  return out;
}

/** One singer's files by the finder's steps. */
function stepsOf(files) {
  const by = (part) => files.filter((f) => f.includes(part));
  return {
    speak: by("/excerpts/spoken/"),
    song: by("/excerpts/straight/"),
    held: [...by("/long_tones/straight/"), ...by("/scales/straight/"), ...by("/arpeggios/straight/")]
  };
}

const median = (v) => {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/** The finder's cues for one singer, each step's recordings read as the finder reads a step. */
export function measureSinger(files, dataDir, VT, detect) {
  const steps = stepsOf(files);
  const frames = (f) => {
    const { x, sr } = readWav(path.join(dataDir, f));
    return framesOf(x, sr, detect);
  };
  const speak = steps.speak.map((f) => VT.measure({ speak: frames(f) }).speak).filter(Boolean);
  const songs = steps.song.map((f) => VT.measure({ song: frames(f) }).song).filter(Boolean);
  const held = steps.held.map((f) => frames(f));
  const lows = held.map((fr) => VT.measure({ low: fr }).low).filter(Number.isFinite);
  const highs = held.map((fr) => VT.measure({ high: fr }).high).filter(Number.isFinite);
  return {
    speak: speak.length ? { p50: median(speak.map((s) => s.p50)) } : null,
    song: songs.length ? { p50: median(songs.map((s) => s.p50)) } : null,
    low: lows.length ? Math.min(...lows) : null,
    high: highs.length ? Math.max(...highs) : null,
    shift: null,
    counts: { speak: speak.length, song: songs.length, held: held.length }
  };
}

/** The dataset's type in the finder's words: countertenor and bass-baritone have no finder type of their own. */
export function finderLabel(type) {
  const t = String(type || "").replace("(?)", "").trim();
  if (t === "mezzo-soprano") return { ids: ["mezzo"], sure: true };
  if (t === "bass-baritone") return { ids: ["bass", "baritone"], sure: true };
  if (t === "countertenor") return { ids: [], sure: false, note: "a countertenor sings in falsetto; the finder has no such type" };
  return { ids: [t], sure: !String(type).includes("(?)") };
}

/** Score one singer: does the finder's list include the dataset's type, and is it first? */
export function scoreSinger(label, result) {
  const names = result.candidates || [];
  const want = finderLabel(label).ids;
  return {
    status: result.status,
    names,
    first: want.length ? want.includes(names[0]) : null,
    listed: want.length ? names.some((n) => want.includes(n)) : null
  };
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function parseArgs(argv) {
  const a = { data: null, out: null, fetch: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--data") a.data = argv[++i];
    else if (argv[i] === "--out") a.out = argv[++i];
    else if (argv[i] === "--fetch") a.fetch = true;
  }
  if (!a.data) throw new Error("usage: node qa/eval/voice-type-replay.mjs --data <dir> [--fetch] [--out report.json]");
  return a;
}

async function fetchMissing(manifest, dataDir) {
  const { openRemoteZip } = await import("./vocalset-zip.mjs");
  const zip = openRemoteZip(manifest.archive.url, manifest.archive.size);
  for (const f of Object.keys(manifest.files)) {
    const out = path.join(dataDir, f);
    if (existsSync(out)) continue;
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, zip.member(f));
  }
}

/**
 * The type whose speaking-pitch anchor is nearest, among the three the
 * sheet's octave leaves: the men sang it an octave down, so a song centre
 * under C4 (60) is a man's. The one cue here that is the singer's own.
 */
export function speechPlace(VT, speak, song) {
  if (!Number.isFinite(speak) || !Number.isFinite(song)) return null;
  const group = song < 60 ? [0, 1, 2] : [3, 4, 5];
  const best = group.reduce((a, i) => (Math.abs(speak - VT.ANCHORS.speak[i]) < Math.abs(speak - VT.ANCHORS.speak[a]) ? i : a));
  return VT.ORDER[best];
}

/** Run every singer twice: every cue as measured, and speech with the sheet's octave only. */
export function runReplay(manifest, dataDir, { VT = loadVoiceType(), detect = shippedDetector() } = {}) {
  const singers = [];
  for (const [id, info] of Object.entries(manifest.singers)) {
    const files = Object.keys(manifest.files).filter((f) => f.startsWith(`data_by_singer/${id}/`));
    const m = measureSinger(files, dataDir, VT, detect);
    const answers = { age: "adult", training: "lessons" };
    const all = VT.classify(answers, m, null, Date.now());
    const cues = { speak: m.speak?.p50 ?? null, song: m.song?.p50 ?? null, low: m.low, high: m.high };
    const spoken = speechPlace(VT, cues.speak, cues.song);
    const want = finderLabel(info.type).ids;
    singers.push({ id, type: info.type, cues, counts: m.counts, all: scoreSinger(info.type, all), speech: { type: spoken, right: want.length ? want.includes(spoken) : null } });
  }
  return { singers, summary: summarize(singers) };
}

/** Counts over the singers the finder has a type for: named at all, the right type listed, listed first, and speech alone right. */
export function summarize(singers) {
  const scored = singers.filter((s) => s.all.listed !== null);
  const count = (k) => scored.filter((s) => s.all[k]).length;
  return {
    n: scored.length,
    named: scored.filter((s) => s.all.status === "labelled").length,
    listed: count("listed"),
    first: count("first"),
    speech: scored.filter((s) => s.speech && s.speech.right).length
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  if (args.fetch) await fetchMissing(manifest, args.data);
  const bad = Object.entries(manifest.files).filter(([f, sha]) => !existsSync(path.join(args.data, f)) || sha256(path.join(args.data, f)) !== sha);
  if (bad.length) throw new Error(`${bad.length} file(s) missing or changed, first ${bad[0][0]} (run with --fetch)`);
  const report = runReplay(manifest, args.data);
  for (const s of report.singers) {
    const c = s.cues;
    const f = (v) => (Number.isFinite(v) ? v.toFixed(1) : "–");
    const listed = s.all.listed === null ? "(no finder type)" : s.all.listed ? "listed" : "MISSED";
    console.log(`${s.id.padEnd(9)} ${s.type.padEnd(14)} speak ${f(c.speak)} song ${f(c.song)} low ${f(c.low)} high ${f(c.high)} -> ${s.all.status} ${s.all.names.join("/")} ${listed}; speech alone ${s.speech.type}`);
  }
  console.log(JSON.stringify(report.summary));
  if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1) + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
