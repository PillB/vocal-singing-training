import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { preferredMirrors, sourceUris, thirdPartySources } from "../../qa/ci-apt-mirrors.mjs";

const aws = "http://us-west-2.ec2.archive.ubuntu.com/ubuntu/";
const official = "https://archive.ubuntu.com/ubuntu/";
const security = "https://security.ubuntu.com/ubuntu/";
test("degraded AWS mirror is removed only with an existing official alternative", () => {
  const fixture = [aws, official, security, ""].join("\n");
  assert.equal(preferredMirrors(fixture), [official, security, ""].join("\n"));
  assert.equal(preferredMirrors(aws + "\n"), aws + "\n");
  const hostile = "https://archive.ubuntu.com.evil.example/ubuntu/\n" + aws;
  assert.equal(preferredMirrors(hostile), hostile);
  assert.equal(preferredMirrors(official + "\n"), official + "\n");
  assert.equal(preferredMirrors(preferredMirrors(fixture)), preferredMirrors(fixture));
});
test("real CLI emits the transformed list and fails on unreadable source", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vt-mirror-"));
  try {
    const input = path.join(dir, "mirrors");
    writeFileSync(input, aws + "\n" + official + "\n");
    const script = fileURLToPath(new URL("../../qa/ci-apt-mirrors.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [script, input], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, official + "\n");
    assert.notEqual(spawnSync(process.execPath, [script, input + ".missing"]).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Wrong behaviour: apt-get update reads packages.microsoft.com, which answered 403 on 2026-12-11, and
// `playwright install --with-deps` exits 100 before fetching a browser library (PR #96, mutation (pricing)).
const ubuntuDeb822 = "Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\nSuites: noble noble-updates\nComponents: main\n\nTypes: deb\nURIs: http://security.ubuntu.com/ubuntu\nSuites: noble-security\n";
const microsoft = "deb [arch=amd64,arm64,armhf signed-by=/usr/share/keyrings/microsoft.gpg] https://packages.microsoft.com/ubuntu/24.04/prod noble main\n";
test("a source outside the Ubuntu archive is set aside; the runner's own Ubuntu sources are kept", () => {
  assert.deepEqual(sourceUris(microsoft), ["https://packages.microsoft.com/ubuntu/24.04/prod"]);
  assert.deepEqual(sourceUris("# deb http://example.org/x noble main\n"), [], "a commented-out line names nothing");
  const entries = [
    { name: "ubuntu.sources", text: ubuntuDeb822 },
    { name: "azure.list", text: "deb http://azure.archive.ubuntu.com/ubuntu noble main\n" },
    { name: "aws.list", text: "deb http://us-west-2.ec2.archive.ubuntu.com/ubuntu noble main\n" },
    { name: "microsoft-prod.list", text: microsoft },
    { name: "lookalike.list", text: "deb https://archive.ubuntu.com.evil.example/ubuntu noble main\n" },
    { name: "mixed.sources", text: "Types: deb\nURIs: https://archive.ubuntu.com/ubuntu https://ppa.launchpadcontent.net/x/ubuntu\n" },
    { name: "empty.list", text: "# nothing\n" }
  ];
  assert.deepEqual(thirdPartySources(entries), ["microsoft-prod.list", "lookalike.list", "mixed.sources"]);
});
test("real CLI lists the third-party files of a sources directory with their paths", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vt-sources-"));
  try {
    writeFileSync(path.join(dir, "ubuntu.sources"), ubuntuDeb822);
    writeFileSync(path.join(dir, "microsoft-prod.list"), microsoft);
    writeFileSync(path.join(dir, "notes.txt"), microsoft);
    const script = fileURLToPath(new URL("../../qa/ci-apt-mirrors.mjs", import.meta.url));
    const r = spawnSync(process.execPath, [script, "--third-party", dir], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, path.join(dir, "microsoft-prod.list") + "\n", "only .list and .sources files are apt sources");
    assert.notEqual(spawnSync(process.execPath, [script, "--third-party", dir + ".missing"]).status, 0, "an unreadable directory fails");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
// Runs qa/ci-apt-mirrors.sh itself on temp paths. `sudo` is a stub that runs its arguments as this
// user; for the failure case `node` is a stub that exits 3, standing in for a CLI that crashes.
function runScript(dir, { failingNode = false } = {}) {
  const bin = path.join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "sudo"), '#!/usr/bin/env bash\n"$@"\n', { mode: 0o755 });
  const nodeStub = failingNode ? "#!/usr/bin/env bash\nexit 3\n" : `#!/usr/bin/env bash\nexec "${process.execPath}" "$@"\n`;
  writeFileSync(path.join(bin, "node"), nodeStub, { mode: 0o755 });
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, APT_SOURCES_DIR: path.join(dir, "sources.list.d"), APT_MIRROR_FILE: path.join(dir, "apt-mirrors.txt") };
  return spawnSync("bash", [path.join(root, "qa/ci-apt-mirrors.sh")], { cwd: root, env, encoding: "utf8" });
}
test("the CI script sets aside third-party sources even with no mirror list, and a failing CLI stops it", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vt-apt-sh-"));
  try {
    const sources = path.join(dir, "sources.list.d");
    mkdirSync(sources);
    writeFileSync(path.join(sources, "ubuntu.sources"), ubuntuDeb822);
    writeFileSync(path.join(sources, "microsoft-prod.list"), microsoft);
    const ok = runScript(dir);
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(readdirSync(sources).sort(), ["microsoft-prod.list.disabled-by-ci", "ubuntu.sources"], "the Microsoft source is renamed, the Ubuntu one kept");
    assert.match(ok.stdout, /no readable runner mirror list/, "the early exit for a missing mirror list came after the set-aside");

    writeFileSync(path.join(sources, "microsoft-prod.list"), microsoft);
    const failed = runScript(dir, { failingNode: true });
    assert.notEqual(failed.status, 0, "a crashing CLI must fail the step, not read as nothing to set aside");
    assert.ok(readdirSync(sources).includes("microsoft-prod.list"), "nothing is renamed when the CLI fails");
    assert.doesNotMatch(failed.stdout, /APT mirror/, "the script stopped before the mirror list");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("the CI script rewrites the runner mirror list when an official archive is listed", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vt-apt-sh-"));
  try {
    const mirrors = path.join(dir, "apt-mirrors.txt");
    writeFileSync(mirrors, aws + "\n" + official + "\n");
    const r = runScript(dir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(mirrors, "utf8"), official + "\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
