// The operator docs must name the worker the site actually calls. When the site moved to the
// vocal-studio account's worker (PR #107), the admin guide still told the operator to check the
// old server's /v1/health, and docs/53 still called the old server production: a health check
// that reads a server nobody uses reports "healthy" while the real one is down.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

/** The host of the worker the site calls, from js/billing-config.js. */
export function siteWorkerHost(config) {
  const m = config.match(/apiBaseUrl:\s*"https:\/\/([a-z0-9.-]+)\/?"/);
  return m ? m[1] : null;
}

/** Every host a doc tells the operator to curl for /v1/health. */
export function healthCheckHosts(doc) {
  return [...doc.matchAll(/curl\b[^\n]*https:\/\/([a-z0-9.-]+\.[a-z]{2,})\/v1\/health/g)].map((m) => m[1]);
}

/** The host in docs/53's "Production Worker" inventory row, or null when the row is missing. */
export function productionRowHost(doc) {
  const row = doc.split("\n").find((line) => /^\| Production Worker\b/.test(line));
  const m = row && row.match(/`([a-z0-9-]+(?:\.[a-z0-9-]+)+)`/);
  return m ? m[1] : null;
}

const SITE = siteWorkerHost(read("js/billing-config.js"));
const OLD = "vocal-studio-entitlements.vocal-studio.workers.dev";

test("the site's config names one worker host to compare the docs with", () => {
  // A workers.dev address before the move, the server's own domain after it (docs/55)
  assert.match(SITE ?? "", /^[a-z0-9-]+(\.[a-z0-9-]+)+\.[a-z]{2,}$/);
});

test("the admin guide's health check names the site's worker", () => {
  const hosts = healthCheckHosts(read("docs/ADMIN-GUIDE.md"));
  assert.ok(hosts.length >= 1, "the admin guide has no curl health check to compare");
  assert.deepEqual([...new Set(hosts)], [SITE]);
});

test("docs/53's production row names the site's worker", () => {
  assert.equal(productionRowHost(read("docs/53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md")), SITE);
});

// Negative controls: the readers above must see the defect they guard against, or the two
// tests above would pass on any doc.
test("the readers flag a doc that still names the old worker, and an absent row", () => {
  const stale = "From any terminal:\n\n```bash\ncurl -sS https://" + OLD + "/v1/health\n```\n";
  assert.deepEqual(healthCheckHosts(stale), [OLD]);
  assert.notEqual(healthCheckHosts(stale)[0], SITE);
  assert.equal(productionRowHost("| Original Worker (no longer called) | `" + OLD + "` | x | y |"), null);
  assert.equal(productionRowHost("| Production Worker (x) | `" + OLD + "` | x | y |"), OLD);
  assert.equal(siteWorkerHost('apiBaseUrl: ""'), null);
});
