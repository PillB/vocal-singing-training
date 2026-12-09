import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { preferredMirrors } from "../../qa/ci-apt-mirrors.mjs";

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
