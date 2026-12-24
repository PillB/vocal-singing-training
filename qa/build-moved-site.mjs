/**
 * What GitHub Pages serves at the old address once the app lives on its own domain (docs/55,
 * "After the move"). Pages answers no 301, so each page the app had there becomes a small page that
 * forwards to the same page on the new address (js/moved.js; meta refresh and canonical for a
 * browser without scripts and for search engines), and any other path lands on 404.html, which
 * forwards the same way. move.html stays a real page with the three scripts it runs, because the
 * new address opens it to bring the practice this browser saved here.
 *
 * Nothing of the app itself is published here any more: an app left at the old address would keep
 * running against a server that only answers the new one.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PAGES, LANDINGS } from "./build-cloudflare-site.mjs";

/** The path GitHub Pages serves this repository under. */
export const BASE = "/vocal-singing-training/";
/** What the old address keeps serving as it is: the bridge page and what it runs. */
export const BRIDGE = ["move.html", "js/storage.js", "js/origin-move.js", "js/move-bridge.js"];
export const FORWARDER = "js/moved.js";
const ORIGIN = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const short = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/** The new address, read from the one place the app names it (js/origin-move.js). */
export function newOrigin(root) {
  const source = readFileSync(join(root, "js/origin-move.js"), "utf8");
  const found = source.match(/\bnewOrigin:\s*"([^"]+)"/);
  if (!found || !ORIGIN.test(found[1])) throw new Error("js/origin-move.js names no new address (newOrigin)");
  return found[1];
}

const escape = (text) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** One forwarding page. `page` is its path at the old address; `null` is 404.html. */
export function forwardPage(site, page) {
  const path = page === null || page === "index.html" ? "/" : `/${page.replace(/(^|\/)index\.html$/, "$1")}`;
  const to = escape(`${site}${path}${path === "/" ? "?from=old" : ""}`);
  const canonical = page === null ? "" : `\n<link rel="canonical" href="${escape(site + path)}">`;
  const host = escape(new URL(site).host);
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="vt-moved-to" content="${escape(site)}">${canonical}
<meta http-equiv="refresh" content="0; url=${to}">
<title>La app tiene una dirección nueva · The app has a new address</title>
<script src="${BASE}${FORWARDER}"></script>
<style>body{margin:0;padding:2rem 1.25rem;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#0c1118;color:#e8edf3}main{max-width:32rem;margin:0 auto}h1{font-size:1.3rem;line-height:1.3;margin:0 0 .75rem}a{color:#6eb4e8}</style>
</head>
<body>
<main>
<h1>La app ahora se llama Arialto</h1>
<p>Ahora está en <a href="${to}">${host}</a>. Tu práctica sigue guardada en este navegador: ábrela allí y toca «Traer mi práctica».</p>
<h1 lang="en">The app is now called Arialto</h1>
<p lang="en">It now lives at <a href="${to}">${host}</a>. Your practice is still saved in this browser: open it there and tap “Bring my practice”.</p>
</main>
</body>
</html>
`;
}

function write(output, path, bytes) {
  const to = join(output, path);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}

/** Writes the old address's site to `output`, which must not exist yet. */
export function buildMovedSite(root, output) {
  if (existsSync(output) && readdirSync(output).length) throw new Error(`${output} is not empty`);
  const site = newOrigin(root);
  const pages = [...PAGES, ...LANDINGS];
  const manifest = {};
  for (const page of pages) write(output, page, forwardPage(site, page));
  write(output, "404.html", forwardPage(site, null));
  for (const path of [...BRIDGE, FORWARDER]) {
    const bytes = readFileSync(join(root, path));
    write(output, path, bytes);
    if (path.endsWith(".js")) manifest[path] = { v: short(bytes), sha: short(bytes) };
  }
  write(output, ".nojekyll", "");
  write(output, "qa/asset-manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  return { site, pages: pages.length + 1, bridge: BRIDGE.length, output };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  try {
    if (process.argv.length !== 3) throw new Error("Usage: node qa/build-moved-site.mjs <new-output-directory>");
    console.log(JSON.stringify(buildMovedSite(root, resolve(process.argv[2]))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
