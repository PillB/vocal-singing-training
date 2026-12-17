#!/usr/bin/env node
/**
 * Install a Playwright browser and its Linux libraries, `npx playwright install --with-deps <browser>`, and try
 * again when apt failed on an Ubuntu mirror caught between two versions of its files.
 *
 *   node qa/ci-install-browser.mjs chromium
 *
 * Night run 49856063654 (2026-12-16) lost mutation (links) before it checked anything: apt-get update read a
 * security.ubuntu.com index whose size did not match its Release file ("File has unexpected size (1312668 !=
 * 1312512). Mirror sync in progress?") and Playwright's install exited 100. That is a race in the archive's own
 * layout (Launchpad bug 972077), not in this repository. Only apt's words for that race are tried again, at most
 * twice, one and then two minutes later. Any other failure, or a third one, fails the step as before. No test runs
 * in this step, so trying it again hides no result (ledger section 19).
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** apt's words for an index or package read while its mirror was between two versions. */
export const MID_SYNC = [/Mirror sync in progress\?/, /Hash Sum mismatch/];
/** The waits before the second and the third try. */
export const WAITS_MS = [60000, 120000];
export const BROWSERS = /^(chromium|webkit|firefox)$/;

export const midSync = (output) => MID_SYNC.some((re) => re.test(output));

/** Run a command, passing its output through as it comes, and keep the last 256 KB of it to read. */
function runEchoed(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let tail = "";
    const pass = (stream, out) =>
      stream.on("data", (chunk) => {
        out.write(chunk);
        tail = (tail + chunk).slice(-262144);
      });
    pass(child.stdout, process.stdout);
    pass(child.stderr, process.stderr);
    child.on("error", (error) => resolve({ status: 127, output: `${tail}${error}` }));
    child.on("close", (status) => resolve({ status: status ?? 1, output: tail }));
  });
}

/**
 * @param {string} browser
 * @param {{run?: Function, sleep?: (ms: number) => Promise<void>, waits?: number[], log?: (line: string) => void}} [io]
 * @returns {Promise<{status: number, attempts: number}>} The last try's exit status, and how many tries were made.
 */
export async function installBrowser(browser, { run = runEchoed, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), waits = WAITS_MS, log = console.log } = {}) {
  for (let attempt = 0; ; attempt++) {
    const { status, output } = await run("npx", ["playwright", "install", "--with-deps", browser]);
    if (status === 0 || attempt >= waits.length || !midSync(output)) return { status, attempts: attempt + 1 };
    log(`::warning::apt read an Ubuntu mirror mid-sync; installing ${browser} again in ${waits[attempt] / 1000} s (try ${attempt + 2} of ${waits.length + 1})`);
    await sleep(waits[attempt]);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [browser] = process.argv.slice(2);
  if (!BROWSERS.test(browser || "")) {
    console.error("usage: ci-install-browser.mjs chromium|webkit|firefox");
    process.exitCode = 2;
  } else {
    installBrowser(browser).then(({ status }) => {
      process.exitCode = status;
    });
  }
}
