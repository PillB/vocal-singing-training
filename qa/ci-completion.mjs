// A skipped job is not a release pass. Check dependency results even when an
// upstream suite failed; no network, secrets or write permissions.
import { fileURLToPath } from "node:url";
import path from "node:path";

export const REQUIRED_JOBS = Object.freeze(["contracts","integration-focus","perf-budget","safari-layout","node-mutation","browser-contracts","mutation","safari-audio","browser","sweep-smoke"]);

export function incompleteJobs(needs) {
  return REQUIRED_JOBS.flatMap((name) => {
    const result = needs?.[name]?.result;
    return result === "success" ? [] : [`${name}: ${result ?? "missing"}`];
  });
}

export function main(raw, log = console.log, error = console.error) {
  let needs;
  try {
    needs = JSON.parse(raw);
  } catch {
    error("CI completion: missing or malformed dependency results");
    return 1;
  }
  const bad = incompleteJobs(needs);
  if (bad.length) {
    bad.forEach((line) => error(`CI completion: ${line}`));
    return 1;
  }
  log(`CI completion: all ${REQUIRED_JOBS.length} required job families succeeded`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.env.NEEDS_JSON);
}
