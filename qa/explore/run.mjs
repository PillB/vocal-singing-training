#!/usr/bin/env node
/**
 * The random explorer: visits the app like people who press things in no
 * sensible order, and stops at the first broken promise (qa/explore/oracles.mjs).
 *
 *   node qa/explore/run.mjs [--seeds 1..200] [--steps 40] [--workers 3] [--out report.json] [--shots DIR]
 *   node qa/explore/run.mjs --replay report.json [--signature "<text>"]   # shrink and print the steps
 *   node qa/explore/run.mjs --self-test                                   # every oracle against its planted defect
 *
 * It serves this checkout itself on a free port. Exit code: 0 no alarm, 1 an
 * alarm (or an oracle that missed its plant), 2 the run itself failed.
 * An alarm is a lead, not a verdict: replay it, then decide whether the app
 * or the explorer is wrong, and turn a real one into a spec of its own.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createRequire } from "node:module";
import { visit, shrink } from "./session.mjs";
import { describe } from "./actions.mjs";
import { PLANTS, PLANT_SCRIPT } from "./plants.mjs";

const { chromium } = createRequire(import.meta.url)("@playwright/test");
const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** "3..7" → [3, 4, 5, 6, 7]; "9" → [9]. */
export function seedsOf(text) {
  const m = /^(\d+)(?:\.\.(\d+))?$/.exec(text);
  if (!m) throw new Error(`--seeds: expected "12" or "1..200", got "${text}"`);
  const [from, to] = [Number(m[1]), Number(m[2] ?? m[1])];
  if (to < from) throw new Error(`--seeds: ${from}..${to} runs backwards`);
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** One row per distinct alarm, the most frequent first, with a seed to replay. */
export function summarise(visits) {
  const rows = new Map();
  for (const v of visits) {
    for (const a of v.alarms) {
      const row = rows.get(a.signature) || { signature: a.signature, example: a.message, seeds: [] };
      if (!row.seeds.includes(v.seed)) row.seeds.push(v.seed);
      rows.set(a.signature, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.seeds.length - a.seeds.length);
}

const freePort = () => new Promise((done, fail) => {
  const s = createServer().once("error", fail).listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); });
});

async function serve() {
  const port = await freePort();
  const child = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) return { base, stop: () => child.kill() };
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error(`the test server never answered on ${base}`);
}

/** Run `job` over `list`, a few at a time. */
async function pool(list, workers, job) {
  const queue = [...list];
  const out = [];
  await Promise.all(Array.from({ length: workers }, async () => {
    while (queue.length) out.push(await job(queue.shift()));
  }));
  return out;
}

async function explore(browser, base, args) {
  const seeds = seedsOf(args.seeds);
  const t0 = Date.now();
  let done = 0;
  const visits = await pool(seeds, Number(args.workers), async (seed) => {
    const v = await visit(browser, seed, { base, steps: Number(args.steps), shots: args.shots });
    if (++done % 25 === 0) console.log(`${done} of ${seeds.length} visits, ${Math.round((Date.now() - t0) / 1000)} s`);
    for (const a of v.alarms) console.log(`seed ${seed}, step ${a.step + 1}: ${a.oracle}: ${a.message}`);
    return v;
  });
  visits.sort((a, b) => a.seed - b.seed);
  const distinct = summarise(visits);
  const actions = visits.reduce((n, v) => n + v.log.length, 0);
  const report = { ranAt: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), visits: visits.length, actions, distinct, failing: visits.filter((v) => v.alarms.length) };
  if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 1)}\n`);
  console.log(`\n${visits.length} visits, ${actions} actions, ${report.seconds} s: ${report.failing.length} visits with an alarm, ${distinct.length} distinct.`);
  for (const r of distinct) console.log(`  ${r.seeds.length}x ${r.example}\n     seeds ${r.seeds.slice(0, 8).join(", ")}`);
  return distinct.length ? 1 : 0;
}

async function replay(browser, base, args) {
  const report = JSON.parse(readFileSync(args.replay, "utf8"));
  const rows = report.distinct.filter((r) => !args.signature || r.signature.includes(args.signature));
  for (const row of rows) {
    const v = report.failing.find((f) => f.seed === row.seeds[0]);
    const again = await visit(browser, v.seed, { base, script: v.log, shots: args.shots });
    console.log(`\n${row.example}\n  seed ${v.seed}: ${JSON.stringify(v.visitor)}`);
    if (!again.alarms.some((a) => a.signature === row.signature)) {
      console.log(`  did not come back on replay (${again.alarms[0]?.message || "no alarm"}): timing, or the network`);
      continue;
    }
    const short = await shrink(browser, v.seed, v.log, row.signature, { base });
    console.log(short.map((a, i) => `  ${i + 1}. ${describe(a)}`).join("\n") || "  (on arrival, before any action)");
  }
  return rows.length ? 1 : 0;
}

/** Every plant must raise its own alarm, and the shipped page none, over the same steps. */
async function selfTest(browser, base) {
  // Seeds 1.. until one draws a returning visitor with a microphone and a quiet page
  const { visitorFrom } = await import("./session.mjs");
  const seed = Array.from({ length: 200 }, (_, i) => i + 1).find((n) => { const v = visitorFrom(n); return !v.firstVisit && v.quiet && v.mic === "voice"; });
  const clean = await visit(browser, seed, { base, script: PLANT_SCRIPT });
  const results = [{ name: "the shipped page", ok: !clean.alarms.length, saw: clean.alarms }];
  results.push(...await pool(PLANTS, 3, async (plant) => {
    const v = await visit(browser, seed, { base, script: PLANT_SCRIPT, plant });
    return { name: `planted: ${plant.oracle}`, ok: v.alarms.some((a) => a.oracle === plant.oracle), saw: v.alarms };
  }));
  for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}: ${r.saw.map((a) => a.message.slice(0, 110)).join("; ") || "no alarm"}`);
  return results.every((r) => r.ok) ? 0 : 1;
}

async function main() {
  const { values: args } = parseArgs({ options: { seeds: { type: "string", default: "1..40" }, steps: { type: "string", default: "40" }, workers: { type: "string", default: "3" }, out: { type: "string" }, replay: { type: "string" }, signature: { type: "string" }, shots: { type: "string" }, "self-test": { type: "boolean" } } });
  const server = await serve();
  const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  try {
    if (args["self-test"]) return await selfTest(browser, server.base);
    return args.replay ? await replay(browser, server.base, args) : await explore(browser, server.base, args);
  } finally {
    await browser.close();
    server.stop();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(2); });
}
