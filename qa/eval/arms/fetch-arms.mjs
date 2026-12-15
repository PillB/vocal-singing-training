#!/usr/bin/env node
/**
 * The arms' npm packages, exactly the versions the registry pre-registered
 * (docs/eval/noise-arms.v1.json): packed from the npm registry, checked
 * against the registry's sha512 integrity, unpacked. Nothing here enters the
 * app; tests/node/noise-arms.test.mjs fails if any of it does before a "go".
 *
 *   node qa/eval/arms/fetch-arms.mjs --out <dir>    # writes <dir>/dirs.json: each package's folder
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const REGISTRY = path.join(ROOT, "docs/eval/noise-arms.v1.json");

/** npm's integrity string ("sha512-<base64>") of a file's bytes. */
export const integrityOf = (buf) => `sha512-${createHash("sha512").update(buf).digest("base64")}`;

/** The npm packages the registry names (an arm without `integrity` is not an npm package). */
export function npmPackages(registry) {
  const out = new Map();
  for (const a of registry.arms) if (a.integrity && /^@?[\w./-]+@[\w.-]+$/.test(a.package)) out.set(a.package, a.integrity);
  return out;
}

/** `npm pack` of one package into `out`; the tarball's path. */
function npmPack(pkg, out) {
  const [{ filename }] = JSON.parse(execFileSync("npm", ["pack", pkg, "--pack-destination", out, "--json", "--silent"], { encoding: "utf8" }));
  return path.join(out, filename);
}

/** Pack, check and unpack each package under `out`; returns { [package]: folder }. */
export function fetchArms(out, registry = JSON.parse(readFileSync(REGISTRY, "utf8")), { pack = npmPack } = {}) {
  mkdirSync(out, { recursive: true });
  const dirs = {};
  for (const [pkg, integrity] of npmPackages(registry)) {
    const dir = path.join(out, pkg.replace(/[^\w.-]+/g, "_"));
    const tgz = pack(pkg, out);
    const got = integrityOf(readFileSync(tgz));
    if (got !== integrity) throw new Error(`${pkg}: integrity ${got}, pre-registered ${integrity}`);
    if (!existsSync(path.join(dir, "package"))) {
      mkdirSync(dir, { recursive: true });
      execFileSync("tar", ["-xzf", tgz, "-C", dir]);
    }
    dirs[pkg] = path.join(dir, "package");
  }
  writeFileSync(path.join(out, "dirs.json"), JSON.stringify(dirs, null, 1) + "\n");
  return dirs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  console.log(JSON.stringify(fetchArms(i > 0 ? process.argv[i + 1] : path.join(ROOT, ".arms")), null, 1));
}
