import { readFileSync } from "node:fs";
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
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(preferredMirrors(readFileSync(process.argv[2], "utf8")));
}
