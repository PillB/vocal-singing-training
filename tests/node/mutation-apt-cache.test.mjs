/**
 * The mutation job takes Chromium's apt packages from the Actions cache once one job has kept them
 * (docs/issues/nightly-flakes-2026-12.md, 39). On some runners the image's mirror served about 20 kB/s, and the
 * 22.7 MB of packages outlasted the 18-minute install: mutation (promises) on 2026-12-22, (lessonsui-5) on 12-23.
 *
 * Wrong behaviours, each a negative control below: the cache read after the install (or not handed to apt), so
 * every job fetches from the mirror again; a key that outlives the runner image or Playwright, so the packages
 * kept are not the ones apt asks for; an empty folder saved when apt kept nothing, which every later job would
 * hit and hand apt nothing; restore and save under different keys or folders.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../../.github/workflows/quality.yml", import.meta.url), "utf8");

/** The steps of one job of a workflow, each as its own text from its "- " to the next step's. */
export function jobSteps(yaml, job) {
  const start = yaml.indexOf(`\n  ${job}:\n`);
  const rest = yaml.slice(start + 1);
  const end = rest.search(/\n {2}[a-z][\w-]*:\n/);
  const text = end < 0 ? rest : rest.slice(0, end);
  return text.slice(text.indexOf("\n    steps:\n")).split(/\n {6}- /).slice(1).map((s) => "- " + s);
}

const PATTERNS = {
  key: /\n\s+id: debs-key\n/,
  restore: /uses: actions\/cache\/restore@[0-9a-f]{40} /,
  hand: /name: Hand the kept packages to apt\n/,
  install: /run: node qa\/ci-install-browser\.mjs chromium/,
  keep: /\n\s+id: kept\n/,
  save: /uses: actions\/cache\/save@[0-9a-f]{40} /
};
const KEY_REF = "key: ${{ steps.debs-key.outputs.key }}";
const ORDER = ["key", "restore", "hand", "install", "keep", "save"];

/** Each rule a name and a check on the job's steps (`s`) at their places (`at`). */
const RULES = [
  ["the cache is read and handed to apt before the install, and kept and saved after it", (s, at) => ORDER.every((k, i) => i === 0 || at[ORDER[i - 1]] < at[k])],
  ["the key names the runner image and the Playwright installed", (s, at) => ["${ImageOS}", "${ImageVersion}", "require('@playwright/test/package.json').version"].every((p) => s[at.key].includes(p))],
  ["the kept packages go to apt's own folder, on a hit only", (s, at) => /if: steps\.debs\.outputs\.cache-hit == 'true'\n/.test(s[at.hand]) && s[at.hand].includes("-exec cp -t /var/cache/apt/archives {} +")],
  ["apt's packages are kept after a miss only, and counted", (s, at) => /if: steps\.debs\.outputs\.cache-hit != 'true'\n/.test(s[at.keep]) && /find \/var\/cache\/apt\/archives [^\n]*-exec cp -t ~\/chromium-debs \{\} \+/.test(s[at.keep]) && s[at.keep].includes('echo "count=$count" >> "$GITHUB_OUTPUT"')],
  ["they are saved after a miss, and only when apt left some", (s, at) => /if: steps\.debs\.outputs\.cache-hit != 'true' && steps\.kept\.outputs\.count != '0'\n/.test(s[at.save])],
  ["restore and save use one key and one folder", (s, at) => [s[at.restore], s[at.save]].every((step) => step.includes(KEY_REF) && step.includes("path: ~/chromium-debs\n"))]
];

/** What is wrong with the job's package cache, as a list of the rules it breaks (empty when right). */
export function cacheFaults(steps) {
  const at = Object.fromEntries(Object.entries(PATTERNS).map(([k, re]) => [k, steps.findIndex((s) => re.test(s))]));
  const missing = Object.keys(at).filter((k) => at[k] < 0);
  if (missing.length) return missing.map((k) => `no ${k} step`);
  return RULES.filter(([, ok]) => !ok(steps, at)).map(([name]) => name);
}

const steps = jobSteps(workflow, "mutation");
const broken = (from, to) => {
  assert.ok(workflow.includes(from), from);
  return cacheFaults(jobSteps(workflow.replace(from, to), "mutation"));
};

test("the mutation job takes Chromium's apt packages from the cache, keeps them after a miss, and keys them on the image and Playwright", () => {
  assert.ok(steps.length > 6, `${steps.length} steps read`);
  assert.deepEqual(cacheFaults(steps), []);
});

test("negative control: the cache read after the install, or never handed to apt, is caught", () => {
  const restore = steps.find((s) => PATTERNS.restore.test(s));
  const install = steps.find((s) => PATTERNS.install.test(s));
  const swapped = workflow.replace(`      ${restore}`, "      @@restore@@").replace(`      ${install}`, `      ${restore}`).replace("      @@restore@@", `      ${install}`);
  assert.notEqual(swapped, workflow);
  assert.deepEqual(cacheFaults(jobSteps(swapped, "mutation")), ["the cache is read and handed to apt before the install, and kept and saved after it"]);
  const hand = steps.find((s) => PATTERNS.hand.test(s));
  assert.deepEqual(broken(`      ${hand}`, ""), ["no hand step"]);
  assert.deepEqual(broken("-exec cp -t /var/cache/apt/archives {} +", "-exec cp -t /tmp {} +"), ["the kept packages go to apt's own folder, on a hit only"]);
});

test("negative control: a key that outlives the image or Playwright is caught", () => {
  assert.deepEqual(broken("chromium-debs-${ImageOS}-${ImageVersion}-playwright", "chromium-debs-${ImageOS}-playwright"), ["the key names the runner image and the Playwright installed"]);
  assert.deepEqual(broken('playwright=$(node -p "require(\'@playwright/test/package.json\').version")', 'playwright=1'), ["the key names the runner image and the Playwright installed"]);
});

test("negative control: an empty folder saved, a save on a hit, or two keys, is caught", () => {
  assert.deepEqual(broken(" && steps.kept.outputs.count != '0'\n", "\n"), ["they are saved after a miss, and only when apt left some"]);
  assert.deepEqual(broken('          echo "count=$count" >> "$GITHUB_OUTPUT"\n', ""), ["apt's packages are kept after a miss only, and counted"]);
  const save = steps.find((s) => PATTERNS.save.test(s));
  assert.deepEqual(broken(save, save.replace(KEY_REF, "key: chromium-debs")), ["restore and save use one key and one folder"]);
});
