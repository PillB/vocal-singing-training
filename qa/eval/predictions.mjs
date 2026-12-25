#!/usr/bin/env node
/**
 * Predictions against reality, for whoever runs the improvement loop
 * (docs/79-IMPROVEMENT-LOOP.md). Each prediction is a claim with a chance,
 * committed before its result exists; this scores the resolved ones, so that
 * over rounds "80 % sure" can be checked to come true about 80 % of the time.
 *
 *   node qa/eval/predictions.mjs [--check]     # --check: only refuse a malformed ledger
 *
 * Skill is against saying 50 % to everything (Brier 0.25): 0 means the odds
 * carried nothing, 1 is perfect, under 0 is worse than not guessing.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brier } from "./calibration.mjs";

export const LEDGER = fileURLToPath(new URL("../../docs/eval/predictions.v1.json", import.meta.url));

/** Why the ledger cannot be scored; empty when it can. */
export function ledgerProblems(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (seen.has(r.id)) out.push(`${r.id}: used twice`);
    seen.add(r.id);
    if (!(r.p > 0 && r.p < 1)) out.push(`${r.id}: expected a chance strictly between 0 and 1, got ${r.p}`);
    if (![0, 1, null].includes(r.outcome)) out.push(`${r.id}: expected outcome 0, 1 or null, got ${r.outcome}`);
    if (r.outcome !== null && !r.observed) out.push(`${r.id}: resolved with nothing observed written down`);
    if (Number.isNaN(Date.parse(r.registered))) out.push(`${r.id}: expected the date it was registered, got ${r.registered}`);
  }
  return out;
}

/** { n, brier, skill, said, was } over the resolved rows; said and was are the mean chance given and the share that came true. */
export function score(rows) {
  const points = rows.filter((r) => r.outcome !== null).map((r) => ({ p: r.p, ok: r.outcome === 1 }));
  if (!points.length) return { n: 0, brier: null, skill: null, said: null, was: null };
  const b = brier(points);
  const mean = (f) => points.reduce((s, x) => s + f(x), 0) / points.length;
  return { n: points.length, brier: b, skill: 1 - b / 0.25, said: mean((x) => x.p), was: mean((x) => (x.ok ? 1 : 0)) };
}

function print(rows) {
  const pct = (v) => `${Math.round(v * 100)} %`;
  const line = (name, s) => (s.n ? `${name}: ${s.n} resolved, said ${pct(s.said)} on average, ${pct(s.was)} came true, Brier ${s.brier.toFixed(3)}, skill ${s.skill.toFixed(2)}` : `${name}: none resolved yet`);
  console.log(line("all", score(rows)));
  for (const area of new Set(rows.map((r) => r.area))) console.log(`  ${line(area, score(rows.filter((r) => r.area === area)))}`);
  for (const r of rows) console.log(`${r.outcome === null ? "open" : r.outcome ? "yes " : "NO  "} ${pct(r.p).padStart(5)} ${r.id} ${r.claim}${r.observed ? ` -> ${r.observed}` : ""}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = JSON.parse(readFileSync(LEDGER, "utf8")).predictions;
  const problems = ledgerProblems(rows);
  for (const p of problems) console.error(`PREDICTIONS: ${p}`);
  if (!problems.length && !process.argv.includes("--check")) print(rows);
  process.exit(problems.length ? 1 : 0);
}
