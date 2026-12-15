/**
 * The arms' go / no-go (docs/eval/noise-arms.v1.json), recomputed from the
 * report so a verdict cannot be written by hand, and the check that no arm
 * without a "go" reaches the shipped app.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/** The value a criterion reads: report.arms[id] at its dotted metric path, at its bound. */
function valueOf(armReport, c) {
  const v = c.metric.split(".").reduce((o, k) => (o == null ? o : o[k]), armReport);
  if (v == null || typeof v !== "object") return v;
  return v[c.bound];
}

const OPS = { ">=": (a, b) => a >= b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, "<": (a, b) => a < b, "==": (a, b) => a === b };

/** Whether one criterion holds; a missing number fails (never a silent pass). */
export function criterionHolds(armReport, c) {
  const v = valueOf(armReport, c);
  return v != null && !(typeof v === "number" && Number.isNaN(v)) && OPS[c.op](v, c.value);
}

/**
 * How well the unsuppressed takes of the clean recordings must match their
 * files for a browser arm's captures to stand for the mixture (plan
 * amendment 14): a copy of a file through Chromium with no processing.
 */
export const OFF_MATCH_MIN = 0.9;

/** Why a browser arm's captures cannot be judged, or null (arms with no captures always can). */
function captureInvalid(r) {
  const a = r.method?.alignment;
  if (!a) return null;
  if (a.offMinR >= OFF_MATCH_MIN && !a.offFailed) return null;
  if (a.offMinR == null || a.offFailed) return `capture check: ${a.offFailed || "every"} unsuppressed take${a.offFailed === 1 ? "" : "s"} of the clean recordings never held, so the capture path is unverified; capture again before judging`;
  return `capture check: an unsuppressed take of a clean recording matched its file at r ${Number(a.offMinR).toFixed(2)}, under ${OFF_MATCH_MIN}; capture again before judging`;
}

/**
 * An arm's verdict from the report: "pending" when the report has no row
 * for it; "not judged" when its captures fail their own check; "go" when
 * every criterion of any one of its uses holds; else "no-go", with the
 * criteria that failed.
 */
export function armVerdict(arm, registry, report) {
  const r = report?.arms?.[arm.id];
  if (!r) return { verdict: "pending", failed: [] };
  const invalid = captureInvalid(r);
  if (invalid) return { verdict: "not judged", failed: [invalid] };
  const failedByUse = arm.use.map((ids) => ids.flatMap((id) => registry.criteria[id].filter((c) => !criterionHolds(r, c)).map((c) => `${id} ${c.metric} ${c.bound} ${c.op} ${c.value}`)));
  const ok = failedByUse.some((f) => !f.length);
  return { verdict: ok ? "go" : "no-go", failed: ok ? [] : failedByUse.flat() };
}

/** The files the shipped site is made of: pages, scripts, styles, workers and the package manifest. */
export function shippedFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) {
        if (!["node_modules", "test", "tests", ".wrangler"].includes(name)) walk(p);
      } else if (/\.(m?js|cjs|html|css|json|wasm|onnx|pt|tflite)$/i.test(name)) out.push(p);
    }
  };
  for (const d of ["js", "css", "workers"]) walk(path.join(root, d));
  for (const name of readdirSync(root)) if (/\.html$/i.test(name) || name === "package.json") out.push(path.join(root, name));
  return out;
}

/** Each marker of an arm without a "go" found in a shipped file: [{ arm, marker, file }]. */
export function armsInShippedApp(registry, files, readText = (f) => readFileSync(f, "utf8")) {
  const hits = [];
  for (const arm of registry.arms.filter((a) => a.verdict !== "go")) {
    for (const f of files) {
      const text = /\.(wasm|onnx|pt|tflite)$/i.test(f) ? path.basename(f) : readText(f).toLowerCase();
      for (const m of arm.markers) if (text.includes(m.toLowerCase())) hits.push({ arm: arm.id, marker: m, file: f });
    }
  }
  return hits;
}

/**
 * Browser processing switched on in a capture constraint: any
 * echoCancellation, noiseSuppression, autoGainControl or voiceIsolation
 * whose value is not false ({ ideal: false } and { exact: false } are
 * false). Chrome's noise suppression is an arm like any other.
 */
export function processingOn(text) {
  const out = [];
  const re = /\b(echoCancellation|noiseSuppression|autoGainControl|voiceIsolation)\s*:\s*(\{[^}]*\}|[^,\n}]+)/g;
  for (const m of text.matchAll(re)) {
    const v = m[2].replace(/\s+/g, "");
    if (!/^(false|!1|\{(ideal|exact):(false|!1)\})$/.test(v)) out.push(`${m[1]}: ${m[2].trim()}`);
  }
  return out;
}
