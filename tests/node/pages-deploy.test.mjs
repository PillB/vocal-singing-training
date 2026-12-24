// The Pages deploy waits for the tests (.github/workflows/deploy.yml).
// Goal behaviour: only a commit that "Quality and production regressions" passed, on a push to main
// in this repository, and still main's tip, is published; the live check runs on what was published.
// Wrong behaviour this file models: the branch build published every push beside the tests, so a
// red commit was live within a minute; a deploy keyed on github.sha publishes main's newest commit,
// which the tests never saw; a renamed workflow or a dropped condition deploys nothing or anything.
// The if: expression is evaluated against event fixtures and the two shell steps are run for real.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const deploy = read(".github/workflows/deploy.yml");
const quality = read(".github/workflows/quality.yml");

/** A job's text: from `  name:` to the next job at the same indent. */
export function jobText(yaml, name) {
  const body = yaml.split(`\n  ${name}:\n`)[1];
  return body === undefined ? null : body.split(/\n  [\w-]+:\n/)[0];
}

/** The folded `if: >-` (or one-line `if:`) of a job, as one line. */
export function jobIf(job) {
  const m = job.match(/^    if: >-\n((?: {6}.*\n?)+)/m) || job.match(/^    if: (.+)$/m);
  return m ? m[1].replace(/\s+/g, " ").trim() : null;
}

/** The run: block of the step named `name`, dedented. */
export function stepRun(yaml, name) {
  const lines = yaml.split("\n");
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (at < 0) return null;
  const stepIndent = lines[at].indexOf("-");
  for (let i = at + 1; i < lines.length && (lines[i].trim() === "" || lines[i].search(/\S/) > stepIndent); i++) {
    if (!/^\s*run: \|\s*$/.test(lines[i])) continue;
    const runIndent = lines[i].search(/\S/);
    const out = [];
    for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || lines[j].search(/\S/) > runIndent); j++) out.push(lines[j]);
    const pad = Math.min(...out.filter((l) => l.trim()).map((l) => l.search(/\S/)));
    return out.map((l) => l.slice(pad)).join("\n");
  }
  return null;
}

/**
 * Evaluate a GitHub `a == 'b' && c == d` expression against a context. Only what deploy.yml uses:
 * dotted context paths, single-quoted literals, == and &&. Anything else throws, so a new operator
 * cannot be read as true by accident.
 */
export function evaluate(expr, ctx) {
  const value = (tok) => {
    const t = tok.trim();
    if (/^'[^']*'$/.test(t)) return t.slice(1, -1);
    if (!/^[\w.]+$/.test(t)) throw new Error(`unsupported operand: ${t}`);
    return t.split(".").reduce((o, k) => (o == null ? undefined : o[k]), ctx);
  };
  return expr.split("&&").every((clause) => {
    const parts = clause.split("==");
    if (parts.length !== 2) throw new Error(`unsupported clause: ${clause}`);
    return value(parts[0]) === value(parts[1]);
  });
}

const run = (over = {}) => ({
  github: {
    repository: "PillB/vocal-singing-training",
    event: {
      workflow_run: {
        conclusion: "success",
        event: "push",
        head_branch: "main",
        head_repository: { full_name: "PillB/vocal-singing-training" },
        ...over
      }
    }
  }
});

test("the deploy listens to the tests workflow by its exact name, on main", () => {
  const name = quality.match(/^name: (.+)$/m)[1].trim();
  const listened = deploy.match(/workflow_run:\n\s+workflows: \[(.+)\]/);
  assert.ok(listened, "deploy.yml has no workflow_run trigger");
  assert.deepEqual(JSON.parse(`[${listened[1]}]`), [name], `deploy.yml listens to ${listened[1]}, quality.yml is named "${name}"`);
  assert.match(deploy, /types: \[completed\]\n\s+branches: \[main\]/);
  assert.doesNotMatch(deploy, /^\s+(push|workflow_dispatch|pull_request):/m, "a trigger other than the tests' completion can publish an untested ref");
});

test("only a green push run of this repository's main deploys", () => {
  const build = jobText(deploy, "build");
  const cond = jobIf(build);
  assert.ok(cond, "the build job has no condition");
  assert.equal(evaluate(cond, run()), true, "control: a green push to main deploys");
  const refused = {
    "a failed run": { conclusion: "failure" },
    "a cancelled run (superseded by a newer push)": { conclusion: "cancelled" },
    "a timed-out run": { conclusion: "timed_out" },
    "the nightly run": { event: "schedule" },
    "a manual run": { event: "workflow_dispatch" },
    "a pull request run": { event: "pull_request", head_branch: "feature" },
    "a fork's branch named main": { event: "pull_request", head_repository: { full_name: "someone/vocal-singing-training" } },
    "a fork's push run": { head_repository: { full_name: "someone/vocal-singing-training" } }
  };
  for (const [what, over] of Object.entries(refused)) assert.equal(evaluate(cond, run(over)), false, `${what} deploys`);
});

test("the evaluator is strict: an operator it does not know throws instead of passing", () => {
  assert.throws(() => evaluate("github.a != 'b'", run()));
  assert.throws(() => evaluate("github.a == 'b' || true", run()));
  assert.equal(evaluate("github.event.workflow_run.conclusion == 'failure'", run()), false);
});

test("it checks out and publishes the commit the tests ran on, not main's newest", () => {
  const build = jobText(deploy, "build");
  assert.match(build, /- uses: actions\/checkout@[0-9a-f]{40} # v4[.0-9]*\n\s+with:\n(?:\s+persist-credentials: false\n)?\s+ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.match(build, /TESTED_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.doesNotMatch(build, /github\.sha\b/, "github.sha under workflow_run is main's current tip, which the tests may not have seen");
});

function gitRepo() {
  const dir = mkdtempSync(join(tmpdir(), "deploy-tip-"));
  const origin = join(dir, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const work = join(dir, "work");
  execFileSync("git", ["init", "-q", "-b", "main", work]);
  const w = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: work, encoding: "utf8" }).trim();
  w("commit", "-q", "--allow-empty", "-m", "tested");
  const tested = w("rev-parse", "HEAD");
  w("remote", "add", "origin", origin);
  w("push", "-q", "origin", "main");
  // The newer commit lands from another clone, as a later merge does, so this checkout's
  // origin/main is stale until the step fetches.
  const newer = () => {
    const other = join(dir, "other");
    execFileSync("git", ["clone", "-q", origin, other]);
    const o = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: other, encoding: "utf8", stdio: "pipe" });
    o("commit", "-q", "--allow-empty", "-m", "newer");
    o("push", "-q", "origin", "main");
  };
  return { work, tested, newer };
}

function tipStep(cwd, tested) {
  const script = stepRun(deploy, "Deploy only main's current tip");
  assert.ok(script, "no tip step");
  const out = join(cwd, "out.txt");
  writeFileSync(out, "");
  const r = spawnSync("bash", ["-e", "-c", script], { cwd, env: { ...process.env, TESTED_SHA: tested, GITHUB_OUTPUT: out }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return { output: readFileSync(out, "utf8").trim(), stdout: r.stdout };
}

test("a tested commit that is still main's tip deploys; one a newer push replaced does not", () => {
  const repo = gitRepo();
  assert.equal(tipStep(repo.work, repo.tested).output, "current=true", "control: the tip deploys");
  repo.newer();
  const stale = tipStep(repo.work, repo.tested);
  assert.equal(stale.output, "current=false", "an older commit would overwrite the newer one");
  assert.match(stale.stdout, /no longer main's tip/);
});

function preflight(answer, status = 0) {
  const script = stepRun(deploy, "Pages publishes from GitHub Actions");
  assert.ok(script, "no Pages preflight step");
  const bin = mkdtempSync(join(tmpdir(), "fake-gh-"));
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "${answer}"\nexit ${status}\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return spawnSync("bash", ["-e", "-c", script], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: "PillB/vocal-singing-training" },
    encoding: "utf8"
  });
}

test("a site still publishing from the branch fails the deploy and names the setting to change", () => {
  assert.equal(preflight("workflow").status, 0, "control: an Actions-published site goes on");
  const legacy = preflight("legacy");
  assert.equal(legacy.status, 1, "a branch-published site keeps putting untested commits live, silently");
  assert.match(legacy.stdout, /Source to 'GitHub Actions'/);
  const unreadable = preflight("HTTP 403", 1);
  assert.equal(unreadable.status, 0, "an unreadable answer is no verdict; deploy-pages reports its own error");
  assert.match(unreadable.stdout, /::warning::Could not read the Pages settings/);
});

test("a deployment in progress is never cancelled, and nothing cancels at workflow level", () => {
  const job = jobText(deploy, "deploy");
  assert.match(job, /concurrency:\n\s+group: pages\n\s+cancel-in-progress: false/);
  assert.doesNotMatch(deploy, /^concurrency:/m, "workflow-level concurrency lets a skipped run cancel a deployment midway");
  assert.match(job, /needs: \[build, site\]\n\s+if: needs\.build\.outputs\.current == 'true'/);
  assert.match(job, /environment:\n\s+name: github-pages/);
});

test("arialto.com gets the tested commit before the old address forwards to it, and the token never meets repository code", () => {
  const site = jobText(deploy, "site");
  assert.ok(site, "nothing deploys the app to its own domain");
  assert.match(site, /needs: build\n\s+if: needs\.build\.outputs\.current == 'true'/, "a commit that is not main's tested tip could deploy");
  assert.match(site, /concurrency:\n\s+group: arialto-site\n\s+cancel-in-progress: false/);
  assert.match(site, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  // The package of exactly that commit, for the site and server its pages name
  assert.match(site, /node qa\/build-cloudflare-site\.mjs --production --site https:\/\/arialto\.com --api https:\/\/api\.arialto\.com "\$TESTED_SHA" "\$RUNNER_TEMP\/arialto-site"/);
  assert.match(site, /TESTED_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  // The secrets appear once each, in the deploy step, after the build ran without them
  const steps = site.split(/\n {6}- /);
  const holding = steps.filter((step) => /secrets\./.test(step));
  assert.equal(holding.length, 1, "the Cloudflare token is in more than one step");
  assert.match(holding[0], /^name: Deploy it to arialto\.com\n/);
  assert.match(holding[0], /npx --yes wrangler@\d+\.\d+\.\d+ deploy --config wrangler\.json/, "wrangler is not pinned");
  assert.match(holding[0], /if \[ -z "\$CLOUDFLARE_API_TOKEN" \] \|\| \[ -z "\$CLOUDFLARE_ACCOUNT_ID" \]; then\n[^\n]*::error::[^\n]*\n\s+exit 1/, "a missing token would not stop the forwarding");
  assert.ok(site.indexOf("build-cloudflare-site.mjs") < site.indexOf("secrets."), "the token is set before the build");
  // What arialto.com serves is compared with the package before the job counts as done
  assert.match(site, /node tests\/helpers\/live-release\.mjs "\$RUNNER_TEMP\/arialto-site\/public" https:\/\/arialto\.com\//);
  assert.ok(site.indexOf("live-release.mjs") > site.indexOf("wrangler"), "checked before it is deployed");
  // Only then may the old address start forwarding
  assert.match(jobText(deploy, "deploy"), /needs: \[build, site\]/, "the old address could forward to a site that is not there yet");
});

test("since the move the old address publishes the forwarding site built from the tested commit, and the live check runs on it", () => {
  const build = jobText(deploy, "build");
  // Not the tree: the app left at the old address would run against a server that only answers the new one (docs/55)
  assert.doesNotMatch(build, /\n\s+path: \.\n/, "the old address would still publish the whole app");
  const made = build.match(/\n\s+run: node qa\/build-moved-site\.mjs "\$RUNNER_TEMP\/([\w-]+)"\n/);
  assert.ok(made, "the forwarding site is not built");
  assert.match(build, new RegExp(`uses: actions\\/upload-pages-artifact@[0-9a-f]{40} # v3[.0-9]*\\n\\s+with:\\n\\s+path: \\$\\{\\{ runner\\.temp \\}\\}\\/${made[1]}\\n`), "the upload is not the directory the forwarding site was built in");
  assert.ok(build.indexOf("build-moved-site.mjs") < build.indexOf("upload-pages-artifact"), "uploaded before it is built");
  assert.ok(existsSync(join(ROOT, ".nojekyll")), "without .nojekyll the branch build ran Jekyll, so the raw tree would differ from what was live");
  const verify = jobText(deploy, "verify");
  assert.ok(verify, "no live check after the deploy");
  assert.match(verify, /needs: deploy\n/);
  assert.match(verify, /uses: \.\/\.github\/workflows\/live-pages\.yml/);
  const live = read(".github/workflows/live-pages.yml");
  assert.match(live, /workflow_call:/, "live-pages.yml cannot be called");
  assert.match(live, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \|\|/, "the live check would compare the site with another commit");
  // The old address is compared with the forwarding site this commit builds, and its forwarding is checked in a browser
  assert.match(live, /node qa\/build-moved-site\.mjs "\$RUNNER_TEMP\/moved-site"\n\s+node tests\/helpers\/live-release\.mjs "\$RUNNER_TEMP\/moved-site" "\$LIVE_URL"\n/, "the old address is compared with the app it no longer serves");
  assert.match(live, /LIVE_MOVED: '1'\n\s+run: npx playwright test tests\/moved-site\.spec\.js/, "nobody checks that the old address forwards");
});
