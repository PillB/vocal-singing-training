#!/usr/bin/env node
/**
 * Parity of the Node host for the published worklet processors
 * (qa/eval/arms/runtime.mjs workletProcessor) with Chromium's own audio
 * thread: GTCRN and Speex on six seconds of a Vocadito recording with
 * noise, once in Node and once in an OfflineAudioContext. Exit 1 unless
 * every sample after the first second is identical.
 *
 *   node qa/eval/arms/worklet-parity.mjs --data <vocadito> --arms-dir .arms
 */
import { createRequire } from "node:module";
import path from "node:path";
import http from "node:http";
import { readFileSync } from "node:fs";
import { workletProcessor } from "./runtime.mjs";
import { readWav } from "../pitch-benchmark.mjs";
import { resample } from "../noise-mix.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const arg = (k) => process.argv[process.argv.indexOf(k) + 1];
const P = path.join(JSON.parse(readFileSync(path.join(arg("--arms-dir"), "dirs.json"), "utf8"))["@sapphi-red/web-noise-suppressor@0.4.2"], "dist");
const voc = readWav(path.join(arg("--data"), "Audio/vocadito_5.wav"));
const x = resample(voc.x.subarray(0, voc.sr * 6), voc.sr, 48000);
let s = 9; const r = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32) - 0.5;
for (let i = 0; i < x.length; i++) x[i] += 0.02 * r();
const results = {};
let failed = false;
for (const id of ["gtcrn", "speex"]) {
  const node = await workletProcessor(`${P}/${id}/workletProcessor.js`, `@sapphi-red/web-noise-suppressor/${id}`, `${P}/${id}.wasm`);
  results[id] = { node: node.process(x) };
}
const page = `<script>
async function render(id, xb64, wasmUrl, n) {
  const bin = atob(xb64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const x = new Float32Array(u8.buffer);
  const wasm = await (await fetch(wasmUrl)).arrayBuffer();
  const ctx = new OfflineAudioContext(1, n, 48000);
  await ctx.audioWorklet.addModule("/" + id + ".js");
  const node = new AudioWorkletNode(ctx, "@sapphi-red/web-noise-suppressor/" + id, { processorOptions: { wasmBinary: wasm, maxChannels: 1 } });
  await new Promise((r) => setTimeout(r, 1000));
  const buf = ctx.createBuffer(1, n, 48000); buf.copyToChannel(x, 0);
  const src = ctx.createBufferSource(); src.buffer = buf; src.connect(node); node.connect(ctx.destination); src.start();
  const out = (await ctx.startRendering()).getChannelData(0);
  let b = ""; const o8 = new Uint8Array(out.buffer); for (let i = 0; i < o8.length; i += 32768) b += String.fromCharCode.apply(null, o8.subarray(i, i + 32768));
  return btoa(b);
}</script>`;
const srv = http.createServer((q, res) => {
  const m = /^\/(gtcrn|speex)(\.js|\.wasm)$/.exec(q.url);
  if (m) { res.setHeader("content-type", m[2] === ".js" ? "text/javascript" : "application/wasm"); return res.end(readFileSync(m[2] === ".js" ? `${P}/${m[1]}/workletProcessor.js` : `${P}/${m[1]}.wasm`)); }
  res.setHeader("content-type", "text/html"); res.end(page);
}).listen(0);
const br = await chromium.launch();
const pg = await br.newPage();
await pg.goto(`http://localhost:${srv.address().port}/`);
const xb64 = Buffer.from(x.buffer, x.byteOffset, x.length * 4).toString("base64");
for (const id of ["gtcrn", "speex"]) {
  const b = Buffer.from(await pg.evaluate(([id, xb, n]) => render(id, xb, "/" + id + ".wasm", n), [id, xb64, x.length]), "base64");
  const y = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
  const a = results[id].node;
  const first = y.findIndex((v) => v !== 0);
  let maxd = 0;
  for (let i = 48000; i < a.length; i++) maxd = Math.max(maxd, Math.abs(a[i] - y[i]));
  console.log(`${id}: Chromium's first non-zero sample ${first}; largest difference after 1 s ${maxd}`);
  failed ||= maxd !== 0;
}
await br.close();
srv.close();
process.exit(failed ? 1 : 0);
