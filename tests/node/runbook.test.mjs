// Falsifiable guard for docs/73-RUNBOOK.md, the page the owner pastes deploy commands from.
// A runbook that names a renamed workflow, an old Wrangler pin, another Worker address or a flag
// the wrapper dropped fails at the worst moment: mid-deploy. And a pasted block with `exit` or a
// top-level `set -e` closes the owner's terminal on the first failed step.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (name) => readFileSync(new URL("../../" + name, import.meta.url), "utf8");
const runbook = read("docs/73-RUNBOOK.md");
const deployMain = read("workers/entitlements/scripts/deploy-main.mjs");
const workflowNames = readdirSync(new URL("../../.github/workflows/", import.meta.url))
  .map((f) => read(".github/workflows/" + f).match(/^name: (.+)$/m)?.[1].trim());

/** The ```bash blocks of a Markdown page. */
export const bashBlocks = (md) => [...md.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);

/**
 * Blocks that would close or wreck an interactive terminal when pasted: an `exit`, or `set -e`
 * (or -u, -o pipefail) outside a ( ... ) subshell, which ends the shell itself on the first failure.
 */
export function unsafeBlocks(md) {
  return bashBlocks(md).filter((block) => {
    if (/(^|[;&|\s])exit\b/.test(block)) return true;
    if (!/\bset -[a-z]*[eu]/.test(block)) return false;
    const body = block.trim();
    return !(body.startsWith("(") && body.endsWith(")"));
  });
}

test("a pasted block with exit, or set -e outside a subshell, is caught; one inside a subshell is not", () => {
  const md = [
    "```bash\n(\n  set -euo pipefail\n  cd ~/x\n)\n```",
    "```bash\nset -euo pipefail\ncd ~/x\n```",
    "```bash\ncd ~/x || exit 1\n```",
    "```bash\n(cd ~/x && ./wrangler.sh --deploy)\n```"
  ].join("\n\n");
  assert.deepEqual(unsafeBlocks(md), ["set -euo pipefail\ncd ~/x\n", "cd ~/x || exit 1\n"]);
});

test("every block in the runbook is safe to paste into a terminal", () => {
  assert.ok(bashBlocks(runbook).length >= 4, "the runbook lost its command blocks");
  assert.deepEqual(unsafeBlocks(runbook), []);
});

test("each workflow the runbook names exists under that exact name", () => {
  const named = [...runbook.matchAll(/"((?:Deploy to GitHub Pages|Quality and production regressions|Deployed Pages verification))"/g)].map((m) => m[1]);
  assert.ok(new Set(named).size === 3, "the runbook no longer names the three workflows");
  for (const name of named) assert.ok(workflowNames.includes(name), `no workflow is named "${name}"`);
});

test("the Wrangler version the runbook pins is the one the deploy wrapper runs", () => {
  const pin = deployMain.match(/const PIN = "([^"]+)"/)[1];
  const used = [...runbook.matchAll(/wrangler@([\w.-]+)/g)].map((m) => m[1]);
  assert.ok(used.length >= 2);
  assert.deepEqual([...new Set(used)], [pin]);
});

test("the Worker address, the live site and the alarm variables match the code", () => {
  const api = read("js/billing-config.js").match(/apiBaseUrl: "([^"]+)"/)[1];
  assert.ok(runbook.includes("`" + api + "`"), `the runbook does not name the Worker the site calls (${api})`);
  const live = read("tests/helpers/live-release.mjs").match(/checkLiveRelease\(root, "([^"]+)"/)[1];
  assert.ok(runbook.includes(live), `the runbook does not name the site the live check reads (${live})`);
  const ping = read(".github/workflows/health-ping.yml");
  for (const v of ["HEALTH_PING", "ENTITLEMENTS_BASE"]) {
    assert.ok(runbook.includes("`" + v + "`") && ping.includes("vars." + v), v);
  }
});

test("the wrapper still takes the flags the runbook uses and prints the line it promises", () => {
  for (const flag of ["--plan", "--deploy", "--enable-events"]) {
    assert.ok(runbook.includes(flag), flag);
    assert.ok(deployMain.includes(`"${flag}"`), `deploy-main.mjs no longer handles ${flag}`);
  }
  assert.match(deployMain, /Deployment verified; analytics \$\{/);
  assert.match(runbook, /Deployment verified; analytics off/);
  assert.match(read("wrangler.sh"), /deploy-main\.mjs/);
});
