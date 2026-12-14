// A skipped job is not a release pass. Check dependency results even when an
// upstream suite failed; no network, secrets or write permissions.
import { fileURLToPath } from "node:url";
import path from "node:path";

export const REQUIRED_JOBS = Object.freeze(["contracts","integration-focus","perf-budget","safari-layout","node-mutation","browser-contracts","mutation","safari-audio","browser","sweep-smoke"]);

/** Why a non-success result is not a release, so the log names the class of failure. */
export function resultHint(result) {
  if (result === "failure") return "a required suite failed; for a matrix, open the failing child rather than rerunning the green ones";
  if (result === "cancelled" || result === "abandoned") return "no verdict. Zero steps plus \"not acquired by Runner of type hosted even after multiple attempts\" is macOS/hosted capacity (commonly macos-latest arm64), not a product failure. Rerun; do not skip the job or count it as a pass";
  if (result === "skipped") return "a skipped required check is not success under branch protection";
  return "";
}

export function incompleteJobs(needs) {
  return REQUIRED_JOBS.flatMap((name) => {
    const result = needs?.[name]?.result;
    if (result === "success") return [];
    const hint = resultHint(result ?? "missing");
    return [`${name}: ${result ?? "missing"}${hint ? ` — ${hint}` : ""}`];
  });
}

/** The job families a draft PR runs (quality.yml); the rest wait for ready_for_review. */
export const DRAFT_JOBS = Object.freeze(["contracts","integration-focus","perf-budget"]);

export function main(raw, log = console.log, error = console.error, draft = false) {
  let needs;
  try {
    needs = JSON.parse(raw);
  } catch {
    error("CI completion: missing or malformed dependency results");
    return 1;
  }
  const bad = incompleteJobs(needs);
  if (bad.length) {
    if (draft) error(`CI completion: draft PR, so only ${DRAFT_JOBS.join(", ")} ran. Mark it ready for review to run every job family; a draft is never complete`);
    bad.forEach((line) => error(`CI completion: ${line}`));
    return 1;
  }
  log(`CI completion: all ${REQUIRED_JOBS.length} required job families succeeded`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.env.NEEDS_JSON, console.log, console.error, process.env.DRAFT === "true");
}
