#!/usr/bin/env node
/**
 * Reproduction check: re-run pYIN from the pinned Python environment and
 * compare it with the committed report (docs/eval/NOISE-BENCHMARK-PLAN.md,
 * "Reproducibility"). If librosa, numpy or our scoring drift, pYIN's raw
 * pitch accuracy on Vocadito moves and this check says by how much.
 *
 *   uv venv --python 3.12 .venv
 *   uv pip install --python .venv/bin/python --require-hashes -r qa/eval/requirements-baselines.txt
 *   node qa/eval/repro-check.mjs --data DIR --python .venv/bin/python
 *
 * Exit 1 when any compared metric differs by more than 0.1 point.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** One tenth of a percentage point, as a fraction. */
export const REPRO_TOL = 0.001;
/** RPA is the brief's metric; VR and OA also move if pYIN's voicing drifts. */
export const REPRO_METRICS = ["RPA", "VR", "OA"];

/** The committed and fresh pYIN rows, by tracker name. */
export function pyinRow(results) {
  return (results || []).find((r) => r && r.tracker === "pYIN (librosa)") || null;
}

/** One line per metric that moved beyond the tolerance, or is missing. */
export function reproBreaches(fresh, committed, tol = REPRO_TOL, metrics = REPRO_METRICS) {
  if (!fresh || !committed) return ["pYIN row missing from " + (fresh ? "the committed report" : "the fresh run")];
  const out = [];
  for (const m of metrics) {
    const a = fresh.answered?.[m]?.point;
    const b = committed.answered?.[m]?.point;
    if (!Number.isFinite(a) || !Number.isFinite(b)) out.push(`${m}: not reported`);
    else if (Math.abs(a - b) > tol + 1e-12) out.push(`${m}: ${(a * 100).toFixed(3)} % now, ${(b * 100).toFixed(3)} % committed (${((a - b) * 100).toFixed(3)} pp)`);
  }
  return out;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
}

function main() {
  const data = arg("--data");
  if (!data) throw new Error("--data DIR (the Vocadito folder) is required");
  const py = arg("--python", ".venv/bin/python");
  const report = arg("--report", path.join(ROOT, "docs/eval/pitch-benchmark-vocadito.json"));
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "repro-")), "pyin.json");
  execFileSync(py, ["-I", path.join(ROOT, "qa/eval/baselines.py"), "--data", data, "--trackers", "pyin", "--reps", "200", "--out", out], { stdio: ["ignore", "ignore", "inherit"] });
  const fresh = pyinRow(JSON.parse(fs.readFileSync(out, "utf8")).results);
  const committed = pyinRow(JSON.parse(fs.readFileSync(report, "utf8")).baselines);
  const breaches = reproBreaches(fresh, committed);
  for (const m of REPRO_METRICS) {
    const a = fresh?.answered?.[m]?.point;
    const b = committed?.answered?.[m]?.point;
    console.log(`${m}: fresh ${Number.isFinite(a) ? (a * 100).toFixed(3) : "-"} %, committed ${Number.isFinite(b) ? (b * 100).toFixed(3) : "-"} %`);
  }
  for (const b of breaches) console.error(`REPRO: ${b}`);
  process.exit(breaches.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
