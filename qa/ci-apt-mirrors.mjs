import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Preserve the image's existing official fallback and signature checks.
const official = /^https:\/\/archive\.ubuntu\.com\/ubuntu\/?(?:\s|$)/;
const ec2 = /^https?:\/\/[a-z0-9-]+\.ec2\.archive\.ubuntu\.com\/ubuntu\/?(?:\s|$)/;
export function preferredMirrors(source) {
  const lines = source.split("\n");
  if (!lines.some((line) => official.test(line.trim()))) return source;
  return lines.filter((line) => !ec2.test(line.trim())).join("\n");
}

// Playwright's --with-deps installs Ubuntu packages only, yet apt-get update reads every source the
// image lists. On 2026-12-11 packages.microsoft.com answered 403 to its InRelease and the update
// failed with exit code 100 before any browser library was fetched (PR #96, mutation (pricing)).
// A source whose every URI is an Ubuntu archive, or the runner's mirror list, is kept; anything
// else is a third-party source this job never installs from.
const ubuntuHost = /^(?:archive|security|ports)\.ubuntu\.com$|^[a-z0-9-]+(?:\.ec2)?\.archive\.ubuntu\.com$/;
function isUbuntuUri(uri) {
  if (/^mirror\+file:\/etc\/apt\/apt-mirrors\.txt$/.test(uri)) return true;
  const m = uri.match(/^https?:\/\/([^/:]+)(?:[:/]|$)/);
  return Boolean(m && ubuntuHost.test(m[1].toLowerCase()));
}
/** The URIs a one-line `deb` entry or a deb822 `URIs:` field names. */
export function sourceUris(text) {
  const out = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    const deb = line.match(/^deb(?:-src)?\s+(?:\[[^\]]*\]\s+)?(\S+)/);
    if (deb) out.push(deb[1]);
    const field = line.match(/^URIs:\s*(.+)$/i);
    if (field) out.push(...field[1].split(/\s+/));
  }
  return out;
}
/** Names of the source files to set aside: they name a URI outside the Ubuntu archive. */
export function thirdPartySources(entries) {
  return entries.filter(({ text }) => sourceUris(text).some((uri) => !isUbuntuUri(uri))).map(({ name }) => name);
}
function listThirdParty(dir) {
  const names = readdirSync(dir).filter((n) => /\.(?:list|sources)$/.test(n));
  const entries = names.map((name) => ({ name, text: readFileSync(path.join(dir, name), "utf8") }));
  return thirdPartySources(entries).map((n) => path.join(dir, n));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "--third-party") {
    const found = listThirdParty(process.argv[3]);
    process.stdout.write(found.length ? found.join("\n") + "\n" : "");
  } else process.stdout.write(preferredMirrors(readFileSync(process.argv[2], "utf8")));
}
