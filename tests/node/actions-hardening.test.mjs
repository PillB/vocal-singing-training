// CI supply chain and token scope (red-team round, 2026-12-17).
//
// Attacks this holds off:
// 1. A moved tag. `uses: actions/x@v4` runs whatever commit the tag names on the
//    day of the run; a compromised or retagged action then runs with the job's
//    token (tj-actions/changed-files, CVE-2025-30066, March 2025: every tag was
//    repointed at a commit that dumped secrets into the log). A 40-character
//    commit is the only immutable reference GitHub offers.
// 2. A persisted token. actions/checkout writes the job's GITHUB_TOKEN into
//    .git/config unless told not to, so any later step, cached directory or
//    artifact that includes .git carries it. No workflow here pushes, so none
//    needs it.
// 3. A token wider than its job. deploy.yml granted pages: write and
//    id-token: write to every job; its build job checks out and runs the tested
//    tree, which therefore held a token that can publish the site.
//
// Oracle: (a) correct: every remote `uses:` names a commit and the version it
// was, every checkout sets persist-credentials: false, and deploy.yml's write
// scopes sit on the deploy job alone; (b) wrong: a tag or branch reference, a
// checkout that keeps its token, or Pages write at the workflow level or on
// build; (c) observable: the workflow text GitHub runs. Each check first runs
// on planted text that must fail, so a check that passes everything is caught.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ROOT = new URL("../..", import.meta.url).pathname;
const FILES = [
  ...readdirSync(join(ROOT, ".github/workflows"))
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => `.github/workflows/${f}`),
  ...readdirSync(join(ROOT, ".github/actions")).map((d) => `.github/actions/${d}/action.yml`)
];
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

/** Each `uses:` of a step or job, with its line, skipping comments. */
function usesLines(text) {
  return text
    .split("\n")
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => /^\s*(?:-\s+)?uses:\s*\S/.test(line));
}

/** Why a `uses:` line is not pinned, or "" when it is (local paths need no pin). */
export function pinProblem(line) {
  const m = /uses:\s*(\S+)(.*)$/.exec(line);
  if (!m) return "no uses";
  const [, ref, rest] = m;
  if (ref.startsWith("./")) return "";
  if (ref.startsWith("docker://")) return /@sha256:[0-9a-f]{64}$/.test(ref) ? "" : "docker image not pinned by digest";
  const at = ref.lastIndexOf("@");
  if (at < 0) return "no version at all";
  if (!/^[0-9a-f]{40}$/.test(ref.slice(at + 1))) return `pinned to "${ref.slice(at + 1)}", a name that can move, not a commit`;
  if (!/#\s*v\d+(?:\.\d+){0,2}\b/.test(rest)) return "commit without a '# vX.Y.Z' comment, so nobody can tell which release it is";
  return "";
}

/** The steps of a text that use actions/checkout, each with the lines of its own block. */
export function checkoutSteps(text) {
  const lines = text.split("\n");
  const out = [];
  lines.forEach((line, i) => {
    const m = /^(\s*)(-\s+)?uses:\s*actions\/checkout@/.exec(line);
    if (!m) return;
    const keyIndent = m[1].length + (m[2] ? m[2].length : 0);
    const block = [line];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() === "") continue;
      const indent = l.length - l.trimStart().length;
      if (indent < keyIndent || (indent === keyIndent && l.trimStart().startsWith("- "))) break;
      if (indent === keyIndent - 2 && l.trimStart().startsWith("- ")) break;
      block.push(l);
    }
    out.push({ n: i + 1, block: block.join("\n") });
  });
  return out;
}

const keepsToken = (block) => !/\n\s+persist-credentials:\s*false\s*(?:#.*)?(?:\n|$)/.test(block);

/** The text of one top-level key's block (`permissions:` at column 0), or "". */
function topLevel(text, key) {
  const m = new RegExp(`^${key}:\\n((?:[ \\t]+.*\\n|\\s*#.*\\n)*)`, "m").exec(text);
  return m ? m[1] : "";
}

/** One job's text, from its `  name:` line to the next job. */
function jobText(text, name) {
  const start = text.indexOf(`\n  ${name}:\n`);
  if (start < 0) return "";
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n  [A-Za-z_][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 2);
}

const writes = (block) => [...block.matchAll(/^\s+([\w-]+):\s*write\b/gm)].map((m) => m[1]);

test("AH1 the pin check refuses a tag, a branch and a bare commit, and passes a commit with its version", () => {
  assert.match(pinProblem("      - uses: actions/checkout@v4"), /can move/);
  assert.match(pinProblem("      - uses: tj-actions/changed-files@main"), /can move/);
  assert.match(pinProblem("      - uses: actions/checkout@v4.4.0"), /can move/);
  assert.match(pinProblem("      - uses: actions/checkout@11d5960a"), /can move/, "a short commit can collide");
  assert.match(pinProblem("      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262"), /comment/);
  assert.match(pinProblem("      - uses: actions/checkout"), /no version/);
  assert.match(pinProblem("      - uses: docker://alpine:3"), /digest/);
  assert.equal(pinProblem("      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0"), "");
  assert.equal(pinProblem("    uses: ./.github/workflows/live-pages.yml"), "", "a local workflow is this commit's own");
  assert.equal(pinProblem("      - uses: ./.github/actions/vocadito"), "");
});

test("AH2 every remote action in every workflow is pinned to a commit", () => {
  assert.ok(FILES.length >= 10, `precondition: found only ${FILES.length} workflow files`);
  const bad = [];
  let seen = 0;
  for (const file of FILES) {
    for (const { line, n } of usesLines(read(file))) {
      seen += 1;
      const why = pinProblem(line);
      if (why) bad.push(`${file}:${n}: ${line.trim()} (${why})`);
    }
  }
  assert.ok(seen >= 50, `precondition: read only ${seen} uses: lines`);
  assert.deepEqual(bad, [], `Pin these to the commit their tag names today, with the version as a comment:\n${bad.join("\n")}\n(git ls-remote --tags https://github.com/<owner>/<repo> lists both.)`);
});

test("AH3 the checkout check sees a step that keeps its token, and one that drops it", () => {
  const kept = "    steps:\n      - uses: actions/checkout@x # v4\n        with:\n          fetch-depth: 0\n      - run: make\n";
  const dropped = "    steps:\n      - uses: actions/checkout@x # v4\n        with:\n          fetch-depth: 0\n          persist-credentials: false\n      - run: make\n";
  const bare = "    steps:\n      - uses: actions/checkout@x # v4\n      - run: make\n";
  const nextStep = "    steps:\n      - uses: actions/checkout@x # v4\n      - uses: other@y\n        with:\n          persist-credentials: false\n";
  assert.equal(keepsToken(checkoutSteps(kept)[0].block), true);
  assert.equal(keepsToken(checkoutSteps(bare)[0].block), true);
  assert.equal(keepsToken(checkoutSteps(nextStep)[0].block), true, "the next step's setting is not this checkout's");
  assert.equal(keepsToken(checkoutSteps(dropped)[0].block), false, "control: a checkout that drops its token passes");
});

test("AH4 no checkout leaves the job's token in .git/config", () => {
  const bad = [];
  let seen = 0;
  for (const file of FILES) {
    for (const { n, block } of checkoutSteps(read(file))) {
      seen += 1;
      if (keepsToken(block)) bad.push(`${file}:${n}`);
    }
  }
  assert.ok(seen >= 20, `precondition: found only ${seen} checkouts`);
  assert.deepEqual(bad, [], `Add "persist-credentials: false" under with: (no workflow here pushes):\n${bad.join("\n")}`);
});

test("AH5 deploy.yml grants Pages write and the OIDC token to the deploy job alone", () => {
  const planted = "permissions:\n  contents: read\n  pages: write\n  id-token: write\n\njobs:\n  build:\n    steps: []\n";
  assert.deepEqual(writes(topLevel(planted, "permissions")), ["pages", "id-token"], "control: the check sees workflow-level writes");

  const deploy = read(".github/workflows/deploy.yml");
  const top = topLevel(deploy, "permissions");
  assert.match(top, /contents: read/, "precondition: deploy.yml's top-level permissions were not found");
  assert.deepEqual(writes(top), [], "deploy.yml grants a write scope to every job, the build job included");

  const build = jobText(deploy, "build");
  assert.match(build, /actions\/checkout@/, "precondition: the build job was not found");
  assert.deepEqual(writes(build), [], "the build job runs the checked-out tree and must hold no write scope");
  assert.match(build, /pages: read/, "the build job reads the Pages settings, so it needs pages: read");

  const job = jobText(deploy, "deploy");
  assert.match(job, /actions\/deploy-pages@/, "precondition: the deploy job was not found");
  assert.deepEqual(writes(job).sort(), ["id-token", "pages"], "deploy-pages needs pages: write and id-token: write on its own job");
  assert.doesNotMatch(job, /actions\/checkout@/, "the job holding the write token must run no repository code");
});

/** Whether a dependabot.yml text keeps semver-major action updates out of its batches, as an ignore rule. */
export function ignoresMajors(text) {
  const block = /\n\s+-\s+package-ecosystem:\s*github-actions\n([\s\S]*?)(?=\n\s+-\s+package-ecosystem:|$)/.exec(`\n${text}`);
  if (!block) return false;
  return /\n\s+ignore:\n\s+-\s+dependency-name:\s*"\*"\n\s+update-types:\s*\[\s*"version-update:semver-major"\s*\]/.test(block[1]);
}

test("AH6 Dependabot proposes minor and patch pins only; a major action release is a reviewed change of its own", () => {
  // The first run without this rule (#138) bumped eight actions by a major version in one PR,
  // upload-pages-artifact v3 to v5 among them (v4 stopped packing dotfiles).
  const base = "version: 2\nupdates:\n  - package-ecosystem: github-actions\n    directory: /\n";
  const rule = '    ignore:\n      - dependency-name: "*"\n        update-types: ["version-update:semver-major"]\n';
  assert.equal(ignoresMajors(base), false, "control: no rule, majors are proposed");
  assert.equal(ignoresMajors(base + rule), true, "control: the rule is seen");
  assert.equal(ignoresMajors(base + rule.replace("semver-major", "semver-patch")), false, "ignoring patches is not ignoring majors");
  assert.equal(ignoresMajors("version: 2\nupdates:\n  - package-ecosystem: npm\n" + rule + base), false, "another ecosystem's rule is not this one's");
  const real = read(".github/dependabot.yml");
  assert.match(real, /package-ecosystem:\s*github-actions/, "precondition: Dependabot keeps the action pins current");
  assert.equal(ignoresMajors(real), true, ".github/dependabot.yml would batch major action releases into the monthly PR");
});
