// How CI gets its browsers' Linux libraries (qa/ci-install-browser.mjs, ledger section 19). The night of
// 2026-12-16 (run 49856063654) was red twice over apt and never over a test: mutation (links) read a
// security.ubuntu.com index mid-sync and its install exited 100, and safari-audio spent 18 of its 25 minutes
// downloading WebKit's 220 MB of libraries at 204 kB/s and was cancelled. The apt words below are copied from
// those job logs. Controls: apt failures that are not a mirror mid-sync, which must fail at once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WAITS_MS, installBrowser, midSync } from "../../qa/ci-install-browser.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MID_SYNC_LOG = [
  "E: Failed to fetch https://security.ubuntu.com/ubuntu/dists/noble-security/main/binary-amd64/Packages.xz  File has unexpected size (1312668 != 1312512). Mirror sync in progress? [IP: 91.189.91.81 443]",
  "E: Some index files failed to download. They have been ignored, or old ones used instead.",
  "Failed to install browsers",
  "Error: Installation process exited with code: 100"
].join("\n");
const HASH_MISMATCH = "E: Failed to fetch https://archive.ubuntu.com/ubuntu/pool/main/g/gcc-14/libstdc++6_14.2.0-4ubuntu2~24.04.2_amd64.deb  Hash Sum mismatch";
const OTHERS = [
  "E: Failed to fetch https://packages.microsoft.com/ubuntu/24.04/prod/dists/noble/InRelease  403  Forbidden [IP: 13.107.246.40 443]",
  "E: Unable to locate package libicu70",
  "E: Could not get lock /var/lib/dpkg/lock-frontend. It is held by process 2190 (apt-get)",
  "Error: ERROR: Playwright does not support webkit on ubuntu20.04-x64"
];

/** A scripted `npx`: each call takes the next answer, and a call past the script fails the test. */
function scripted(answers) {
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, ...args].join(" "));
    if (!answers.length) throw new Error(`called once more than scripted: ${cmd} ${args.join(" ")}`);
    return answers.shift();
  };
  return { run, calls };
}
const ok = { status: 0, output: "webkit downloaded" };
const syncFail = { status: 1, output: MID_SYNC_LOG };

test("apt's words for a mirror caught mid-sync are told from every other apt failure", () => {
  assert.equal(midSync(MID_SYNC_LOG), true);
  assert.equal(midSync(HASH_MISMATCH), true);
  for (const other of OTHERS) assert.equal(midSync(other), false, other);
});

test("a mirror mid-sync is tried again after a minute; any other failure fails at once; three mid-syncs fail", async () => {
  const quiet = () => {};
  const once = scripted([syncFail, ok]);
  const slept = [];
  assert.deepEqual(await installBrowser("chromium", { run: once.run, sleep: async (ms) => slept.push(ms), log: quiet }), { status: 0, attempts: 2 });
  assert.deepEqual(slept, [60000]);
  assert.deepEqual(once.calls, ["npx playwright install --with-deps chromium", "npx playwright install --with-deps chromium"]);
  // Controls: green at once is one try, and a failure that is not a mirror mid-sync is not tried again.
  const green = scripted([ok]);
  assert.deepEqual(await installBrowser("webkit", { run: green.run, sleep: async () => assert.fail("no wait"), log: quiet }), { status: 0, attempts: 1 });
  for (const other of OTHERS) {
    const failed = scripted([{ status: 100, output: other }]);
    assert.deepEqual(await installBrowser("chromium", { run: failed.run, sleep: async () => assert.fail("no wait"), log: quiet }), { status: 100, attempts: 1 }, other);
  }
  // Bounded: the archive still mid-sync after three minutes is a red step, with apt's own exit status.
  const stuck = scripted([syncFail, syncFail, { status: 100, output: MID_SYNC_LOG }]);
  const waits = [];
  assert.deepEqual(await installBrowser("chromium", { run: stuck.run, sleep: async (ms) => waits.push(ms), log: quiet }), { status: 100, attempts: 3 });
  assert.deepEqual(waits, WAITS_MS);
  assert.deepEqual(WAITS_MS, [60000, 120000]);
});

test("the CLI passes npx's output through and ends with its exit status", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-install-"));
  try {
    const npx = path.join(dir, "npx");
    fs.writeFileSync(npx, `#!/bin/sh\necho "npx $*"\necho "E: Unable to locate package libicu70" >&2\nexit 7\n`, { mode: 0o755 });
    const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` };
    const red = spawnSync(process.execPath, [path.join(root, "qa/ci-install-browser.mjs"), "webkit"], { cwd: root, env, encoding: "utf8" });
    assert.equal(red.status, 7);
    assert.equal(red.stdout, "npx playwright install --with-deps webkit\n");
    assert.match(red.stderr, /Unable to locate package libicu70/);
    fs.writeFileSync(npx, "#!/bin/sh\necho done\n", { mode: 0o755 });
    assert.equal(spawnSync(process.execPath, [path.join(root, "qa/ci-install-browser.mjs"), "chromium"], { cwd: root, env, encoding: "utf8" }).status, 0, "control: green");
    assert.equal(spawnSync(process.execPath, [path.join(root, "qa/ci-install-browser.mjs"), "chrome; rm -rf ."], { cwd: root, env, encoding: "utf8" }).status, 2, "a browser name is one of Playwright's three");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const workflows = fs
  .readdirSync(path.join(root, ".github/workflows"))
  .filter((f) => f.endsWith(".yml"))
  .map((f) => ({ file: f, text: fs.readFileSync(path.join(root, ".github/workflows", f), "utf8") }));

/** One job's text in a workflow: from its key to the next job's key. */
function jobText(yaml, name) {
  const start = yaml.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `no job ${name}`);
  const next = yaml.slice(start + 1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next < 0 ? yaml.slice(start) : yaml.slice(start, start + 1 + next);
}

/** The Playwright version package-lock.json installs, for @playwright/test and playwright-core alike. */
function lockedPlaywright() {
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")).packages;
  const versions = new Set(["node_modules/@playwright/test", "node_modules/playwright", "node_modules/playwright-core"].map((k) => lock[k]?.version).filter(Boolean));
  assert.equal(versions.size, 1, `one Playwright version in package-lock.json, not ${[...versions]}`);
  return [...versions][0];
}

/** What is wrong with a job that runs in Playwright's image; empty when nothing is. */
function imageProblems(job, version) {
  const problems = [];
  const image = job.match(/\n {4}container:\n {6}image: (\S+)\n/)?.[1];
  if (!image) return ["no Playwright image: apt would fetch WebKit's libraries at run time"];
  const [tag, digest] = image.split("@");
  if (tag !== `mcr.microsoft.com/playwright:v${version}-noble`) problems.push(`image ${tag}, not Playwright ${version} on Ubuntu 24.04 (the runner's own release)`);
  // A tag can be pushed again; a digest names one image, as every action here is pinned to one commit.
  if (!/^sha256:[0-9a-f]{64}$/.test(digest || "")) problems.push(`image ${image} is not pinned by its digest`);
  if (!/\n {6}options: [^\n]*--ipc=host/.test(job) || !/\n {6}options: [^\n]*--init/.test(job)) problems.push("options without --ipc=host and --init");
  if (/playwright install|ci-install-browser|ci-apt-mirrors/.test(job)) problems.push("installs browsers or libraries in the image that already holds them");
  return problems;
}

test("safari-audio runs in Playwright's image for the locked Playwright, and fetches nothing from apt", () => {
  const version = lockedPlaywright();
  const job = jobText(fs.readFileSync(path.join(root, ".github/workflows/quality.yml"), "utf8"), "safari-audio");
  assert.deepEqual(imageProblems(job, version), []);
  // Wrong behaviours, one at a time: the image of another Playwright (its browsers would not be the ones the
  // test runner looks for), of another Ubuntu, unpinned, without the advised options, back on apt.
  const swap = (from, to) => job.replace(from, to);
  const tag = `mcr.microsoft.com/playwright:v${version}-noble@`;
  assert.match(imageProblems(swap(tag, "mcr.microsoft.com/playwright:v1.60.0-noble@"), version).join(), /not Playwright/);
  assert.match(imageProblems(swap(tag, `mcr.microsoft.com/playwright:v${version}-jammy@`), version).join(), /not Playwright/);
  assert.match(imageProblems(swap(tag, "mcr.microsoft.com/playwright:latest@"), version).join(), /not Playwright/);
  assert.match(imageProblems(job.replace(/@sha256:[0-9a-f]{64}\n/, "\n"), version).join(), /is not pinned by its digest/, "a tag alone can be pushed again");
  assert.match(imageProblems(job.replace(/@sha256:[0-9a-f]{64}\n/, "@sha256:5b8f\n"), version).join(), /is not pinned by its digest/);
  assert.match(imageProblems(swap("--ipc=host --init", "--init"), version).join(), /--ipc=host and --init/);
  assert.match(imageProblems(`${job}      - run: npx playwright install --with-deps webkit\n`, version).join(), /already holds them/);
  assert.match(imageProblems(job.replace(/\n {4}container:\n(?: {6}.*\n)+/, "\n"), version).join(), /apt would fetch/);
});

test("every other apt install of a browser's libraries goes through qa/ci-install-browser.mjs", () => {
  let wrapped = 0;
  for (const { file, text } of workflows) {
    assert.doesNotMatch(text, /npx playwright install --with-deps/, `${file}: a mirror mid-sync would fail the job before any test`);
    wrapped += (text.match(/node qa\/ci-install-browser\.mjs (chromium|webkit|firefox|\$\{\{ matrix\.browser \}\})/g) || []).length;
  }
  assert.ok(wrapped >= 12, `${wrapped} installs through the wrapper`);
  // Control: macOS has no apt, and installs the browser alone.
  assert.match(jobText(fs.readFileSync(path.join(root, ".github/workflows/quality.yml"), "utf8"), "safari-layout"), /\n {6}- run: npx playwright install webkit\n/);
});
