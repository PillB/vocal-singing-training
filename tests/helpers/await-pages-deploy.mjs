/**
 * Wait for a commit's GitHub Pages deployment, then for the site to serve that release.
 *
 * The deployed-site check (live-pages.yml) listened for the "pages build and deployment" workflow,
 * which GitHub runs as a dynamic workflow that never raises workflow_run: in 30 runs it never ran
 * after a deploy, only by hand. It now runs on every push to main and starts here: the deployments
 * API names the push's Pages deployment and its states (waiting, queued, in_progress, then success,
 * failure or error; inactive once a later deployment replaced it). After success the CDN may still
 * serve the old bytes for a while (GitHub: "up to 10 minutes"), so the release check is read again
 * until it passes or the deadline passes, and how long that took is printed.
 *
 *   GH_TOKEN=... GITHUB_REPOSITORY=owner/repo node tests/helpers/await-pages-deploy.mjs <sha>
 *
 * Exit 0 with verify=true in $GITHUB_OUTPUT: deployed and served. Exit 0 with verify=false: a later
 * deployment replaced this one, whose own run checks it. Anything else fails the job.
 */
import fs from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkLiveRelease } from "./live-release.mjs";

const PAGES_URL = "https://pillb.github.io/vocal-singing-training/";

/** What a deployment's statuses (newest first, as the API lists them) say. */
export function deploymentState(statuses) {
  const latest = statuses[0];
  if (!latest) return "pending";
  if (latest.state === "success") return "success";
  if (latest.state === "failure" || latest.state === "error") return "failed";
  // GitHub sets inactive on a deployment when a later one to the same environment goes live.
  if (latest.state === "inactive") return "superseded";
  return "pending";
}

/**
 * Poll the deployments API until the commit's newest deployment to `environment` ends.
 * @param {{sha: string, repo: string, environment?: string, api: (path: string) => Promise<any>,
 *   sleep: (ms: number) => Promise<void>, now: () => number, deadlineMs: number, everyMs?: number}} o
 * @returns {Promise<{state: "success"|"superseded", id: number, url?: string, waitedMs: number}>}
 */
export async function awaitDeployment({ sha, repo, environment = "github-pages", api, sleep, now, deadlineMs, everyMs = 15000 }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`await-pages-deploy: ${sha} is not a full commit SHA (the API matches only those)`);
  const start = now();
  let seen = "no deployment yet";
  for (;;) {
    const deployments = await api(`repos/${repo}/deployments?sha=${sha}&environment=${environment}&per_page=10`);
    const newest = [...deployments].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    if (newest) {
      const statuses = await api(`repos/${repo}/deployments/${newest.id}/statuses?per_page=20`);
      const state = deploymentState(statuses);
      seen = `deployment ${newest.id} ${statuses[0]?.state || "with no status"}`;
      if (state === "success" || state === "superseded") {
        return { state, id: newest.id, url: statuses[0].environment_url || undefined, waitedMs: now() - start };
      }
      if (state === "failed") throw new Error(`await-pages-deploy: ${environment} ${seen} for ${sha}: ${statuses[0]?.log_url || ""}`);
    }
    if (now() - start >= deadlineMs) {
      throw new Error(`await-pages-deploy: ${seen} for ${sha} after ${Math.round(deadlineMs / 60000)} min on ${environment}`);
    }
    await sleep(everyMs);
  }
}

/** Read the release check again until the site serves this release, or the deadline passes. */
export async function awaitRelease({ check, sleep, now, deadlineMs, everyMs = 20000 }) {
  const start = now();
  for (;;) {
    try {
      return { ...(await check()), waitedMs: now() - start };
    } catch (error) {
      if (now() - start >= deadlineMs) throw error;
      await sleep(everyMs);
    }
  }
}

function github(token) {
  return async (path) => {
    const response = await fetch(`https://api.github.com/${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error(`await-pages-deploy: HTTP ${response.status} for ${path}`);
    return response.json();
  };
}

async function main(sha) {
  const clock = { sleep: (ms) => new Promise((done) => setTimeout(done, ms)), now: () => Date.now() };
  const output = (line) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, line + "\n");
  const api = github(process.env.GH_TOKEN || process.env.GITHUB_TOKEN);
  const deploy = await awaitDeployment({ sha, repo: process.env.GITHUB_REPOSITORY, api, ...clock, deadlineMs: 30 * 60000 });
  if (deploy.state === "superseded") {
    console.log(`::notice::Pages deployment ${deploy.id} of ${sha} was replaced by a later one; that push's run checks the site.`);
    output("verify=false");
    return;
  }
  console.log(`Pages deployment ${deploy.id} of ${sha} succeeded after ${Math.round(deploy.waitedMs / 1000)} s of waiting here.`);
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const served = await awaitRelease({ check: () => checkLiveRelease(root, deploy.url || PAGES_URL), ...clock, deadlineMs: 10 * 60000 });
  console.log(`The site serves ${sha} (index.html and ${served.assets} versioned assets), ${Math.round(served.waitedMs / 1000)} s after the deployment's success.`);
  output("verify=true");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
