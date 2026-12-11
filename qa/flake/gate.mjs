#!/usr/bin/env node
/**
 * The one check a branch ruleset requires: quality.yml's `quality-gate` job, which needs every other
 * job and runs even when they fail (`if: always()`). A ruleset that named each job would leave a PR
 * waiting forever on a job a condition skipped, and would need editing with every new job.
 *
 *   NEEDS='${{ toJSON(needs) }}' node qa/flake/gate.mjs <job,job,...>
 *
 * Red when any job failed or was cancelled, and when a job named on the command line (the jobs this
 * event must run) did not succeed: a job a wrong condition skipped is a check that never ran, and
 * "skipped" would otherwise pass. Jobs not named may be skipped (the nightly's sweeps on a PR).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @param {Object<string, {result: string}>} needs As `toJSON(needs)` gives it.
 * @param {string[]} required Jobs that must have succeeded.
 * @returns {{ok: boolean, lines: string[]}}
 */
export function gate(needs, required) {
  const lines = [];
  for (const name of required) {
    if (!needs[name]) lines.push(`${name}: not among the jobs the gate needs`);
  }
  for (const [name, { result }] of Object.entries(needs)) {
    if (result === "failure" || result === "cancelled") lines.push(`${name}: ${result}`);
    else if (required.includes(name) && result !== "success") lines.push(`${name}: ${result}, but this event must run it`);
  }
  return { ok: lines.length === 0, lines };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const needs = JSON.parse(process.env.NEEDS || "{}");
  const required = (process.argv[2] || "").split(",").map((s) => s.trim()).filter(Boolean);
  const { ok, lines } = gate(needs, required);
  for (const [name, { result }] of Object.entries(needs)) console.log(`${result.padEnd(9)} ${name}`);
  for (const line of lines) console.log(`::error::${line}`);
  console.log(ok ? "quality-gate: green" : `quality-gate: red (${lines.length})`);
  process.exitCode = ok ? 0 : 1;
}
