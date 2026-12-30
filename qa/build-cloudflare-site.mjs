/** Package an exact committed static release, never the operator's working directory. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const API = "https://api.arialto.com";
export const PAGES = ["index.html", "guide.html", "privacy.html", "terms.html", "libro-de-reclamaciones.html", "admin.html", "qa/index.html"];
const DATA = "data/technical-coaching-protocol.v1.json";
const CONFIG = "js/billing-config.js";
// The web app manifest index.html links, and the icons it and the page name (an apple-touch-icon is read from the page)
const APP_MANIFEST = "manifest.webmanifest";
const TOUCH_ICON = "icons/apple-touch-icon.png";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const NOTICE = `<aside role="note" style="margin:1rem;padding:1rem;border:2px solid currentColor;border-radius:8px">
<p lang="es"><strong>Vista previa de práctica local.</strong> Esta copia guarda el progreso solo en este navegador. Las cuentas, compras y sincronización existentes siguen en <a href="https://arialto.com/">Arialto</a>.</p>
<p lang="en"><strong>Local practice preview.</strong> This copy saves progress in this browser only. Existing accounts, purchases and sync remain on <a href="https://arialto.com/">Arialto</a>.</p>
</aside>`;

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}

/** Git mode checking also rejects committed symlinks; untracked files cannot enter. */
function blob(root, sha, path) {
  const entry = git(root, ["ls-tree", sha, "--", path]);
  if (!entry.startsWith("100644 blob ")) throw new Error(`Static release: missing/non-regular committed file ${path}`);
  return git(root, ["show", `${sha}:${path}`]);
}

/** A committed binary file, byte for byte (blob() reads text). */
function blobBytes(root, sha, path) {
  const entry = git(root, ["ls-tree", sha, "--", path]);
  if (!entry.startsWith("100644 blob ")) throw new Error(`Static release: missing/non-regular committed file ${path}`);
  return execFileSync("git", ["show", `${sha}:${path}`], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
}

/** The manifest and every icon it names, plus the page's touch icon: a preview without them answers the page's links with 404. */
function appFiles(root, sha) {
  const text = blob(root, sha, APP_MANIFEST);
  const icons = (JSON.parse(text).icons || []).map((i) => i.src);
  const out = new Map([[APP_MANIFEST, text]]);
  for (const path of new Set([...icons, TOUCH_ICON])) {
    if (!/^icons\/[\w-]+\.png$/.test(path)) throw new Error(`Static release: forbidden icon path ${path}`);
    out.set(path, blobBytes(root, sha, path));
  }
  return out;
}

function publicAssets(root, sha) {
  const manifest = JSON.parse(blob(root, sha, "qa/asset-manifest.json"));
  const files = new Map();
  for (const [path, info] of Object.entries(manifest)) {
    if (!/^(?:js|css|qa)\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:js|css)$/.test(path)) {
      throw new Error(`Static release: forbidden asset path ${path}`);
    }
    const content = blob(root, sha, path);
    if (digest(content).slice(0, 16) !== info.sha || typeof info.v !== "string") throw new Error(`Static release: stale manifest for ${path}`);
    files.set(path, content);
  }
  return { files, manifest };
}

function practiceOnly(files, manifest, sha) {
  const source = files.get(CONFIG);
  const needle = `apiBaseUrl: "${API}"`;
  if (typeof source !== "string" || source.split(needle).length !== 2) throw new Error("Static release: review changed backend configuration before publishing preview");
  const closed = source.replace(needle, 'apiBaseUrl: ""');
  const previous = manifest[CONFIG].v;
  const version = `${previous}-cf-preview-${sha.slice(0, 12)}`;
  files.set(CONFIG, closed);
  manifest[CONFIG] = { ...manifest[CONFIG], v: version, sha: digest(closed).slice(0, 16) };
  return { previous, version };
}

function previewPage(html, stamp, page) {
  if (!/<body(?:\s[^>]*)?>/.test(html)) throw new Error(`Static release: missing body in ${page}`);
  const old = `billing-config.js?v=${stamp.previous}`;
  const current = html.replaceAll(old, `billing-config.js?v=${stamp.version}`);
  return current.replace(/<body(?:\s[^>]*)?>/, (body) => body + NOTICE);
}

function previewHeaders(sha, html) {
  const hashes = [...new Set(html.match(/'sha256-[a-zA-Z0-9+/=]+'/g) || [])].join(" ");
  const csp = `default-src 'self'; script-src 'self' ${hashes}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;
  return `/*\n  X-Robots-Tag: noindex, nofollow\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: microphone=(self), camera=(), geolocation=()\n  X-Vocal-Source: ${sha}\n  Content-Security-Policy: ${csp}\n`;
}

function checkSource(root, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Static release: require an exact 40-character source commit");
  git(root, ["cat-file", "-e", `${sha}^{commit}`]);
}

/** Write every file under <output>/public and the Worker's config; an existing destination is refused, not overwritten. */
function writeRelease(output, files, wrangler) {
  mkdirSync(output);
  for (const [path, content] of files) {
    const full = join(output, "public", path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  writeFileSync(join(output, "wrangler.json"), JSON.stringify(wrangler, null, 2) + "\n");
}

/** No API, signing key, data migration, account lookup or secret is part of this build. */
export function buildCloudflareSite(root, sha, output, options = {}) {
  if (options.mode === "production") return buildProductionSite(root, sha, output, options);
  checkSource(root, sha);
  const { files, manifest } = publicAssets(root, sha);
  const stamp = practiceOnly(files, manifest, sha);
  for (const page of PAGES) files.set(page, previewPage(blob(root, sha, page), stamp, page));
  files.set(DATA, blob(root, sha, DATA));
  for (const [path, content] of appFiles(root, sha)) files.set(path, content);
  files.set("qa/asset-manifest.json", JSON.stringify(manifest, null, 2) + "\n");
  files.set("release.json", JSON.stringify({ sourceSha: sha, mode: "local-practice-preview", accounts: false, payments: false, sync: false, assets: Object.keys(manifest).length }, null, 2) + "\n");
  files.set("robots.txt", "User-agent: *\nDisallow: /\n");
  files.set("_headers", previewHeaders(sha, files.get("index.html")));
  // Refuse an existing destination, rather than deleting/copying over operator data.
  writeRelease(output, files, { name: "vocal-studio", compatibility_date: "2026-11-26", workers_dev: true, assets: { directory: "./public", html_handling: "auto-trailing-slash", not_found_handling: "none" } });
  return { sourceSha: sha, files: files.size, assets: Object.keys(manifest).length };
}

// The production site (docs/55, "Production on the app's own domain"). Unlike the preview it publishes the
// commit's files byte for byte: nothing is rewritten, so what was reviewed and tested is what is served. It
// adds only the response headers GitHub Pages cannot send, robots.txt, release.json and the Worker's config.
// The landing pages and their preview pictures: GitHub Pages serves every committed file, so links to them work
// there; here a file is served only if it is listed.
export const LANDINGS = ["voz/index.html", "voice/index.html"];
// What any other address answers, with a 404 status: without it the browser showed its own blank error page.
const NOT_FOUND = "404.html";
const LANDING_IMAGES = ["voz/og.png", "voice/og.png"];
const ORIGIN = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
// Absolute links a page gives about itself, where search engines and link previews send people: canonical and
// language links, and the preview's address and picture. Read per tag, so the attributes' order does not matter.
const SELF_TAGS = [[/<link\b[^>]*>/gi, /\srel=["'](?:canonical|alternate)["']/i, /\shref=["']([^"']+)["']/i], [/<meta\b[^>]*>/gi, /\sproperty=["']og:(?:url|image)["']/i, /\scontent=["']([^"']+)["']/i]];

function selfLinks(html) {
  const out = [];
  for (const [tags, kind, value] of SELF_TAGS) {
    for (const [tag] of html.matchAll(tags)) {
      const m = kind.test(tag) && tag.match(value);
      if (m) out.push(m[1]);
    }
  }
  return out;
}

function productionOptions(options) {
  const { site, api, rehearsal = false, name = "arialto-site" } = options;
  for (const [label, value] of [["site", site], ["api", api]]) {
    if (typeof value !== "string" || !ORIGIN.test(value)) throw new Error(`Static release: --${label} must be an https origin with no path, not ${JSON.stringify(value)}`);
  }
  if (site === api) throw new Error("Static release: the site and the server need addresses of their own");
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error(`Static release: bad Worker name ${JSON.stringify(name)}`);
  return { site, api, rehearsal: rehearsal === true, name };
}

/** The commit must already call the server it will be served with: production rewrites nothing to make it so. */
function checkServer(files, api) {
  const source = files.get(CONFIG);
  if (typeof source !== "string" || source.split(`apiBaseUrl: "${api}"`).length !== 2) {
    throw new Error(`Static release: ${CONFIG} at this commit does not name the server ${api}`);
  }
}

/** Each page's own policy must let it reach the server, or every account call fails in the browser. */
function checkPage(html, page, opts) {
  if (!/<body(?:\s[^>]*)?>/.test(html)) throw new Error(`Static release: missing body in ${page}`);
  const connect = (html.match(/connect-src ([^;"]*)/) || [])[1];
  if (connect === undefined || !connect.split(/\s+/).includes(opts.api)) {
    throw new Error(`Static release: ${page}'s content security policy does not let it reach ${opts.api}`);
  }
  if (opts.rehearsal) return;
  for (const href of selfLinks(html)) {
    if (!href.startsWith(`${opts.site}/`)) throw new Error(`Static release: ${page} names ${href} as its own address, not one on ${opts.site}`);
  }
}

function productionHeaders(sha, rehearsal) {
  const all = [
    "/*",
    "  Strict-Transport-Security: max-age=31536000; includeSubDomains",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "  Permissions-Policy: microphone=(self), camera=(), geolocation=()",
    // Google's sign-in popup needs its opener kept; so does the popup that carries practice from the old address
    "  Cross-Origin-Opener-Policy: same-origin-allow-popups",
    // Only what a <meta> policy cannot say: each page's own policy still governs scripts and connections
    "  Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    "  X-Frame-Options: DENY",
    `  X-Vocal-Source: ${sha}`
  ];
  if (rehearsal) all.push("  X-Robots-Tag: noindex, nofollow");
  const hidden = ["/admin*", "/qa/*"].flatMap((path) => [path, "  X-Robots-Tag: noindex, nofollow"]);
  return [...all, ...hidden].join("\n") + "\n";
}

function productionRobots(opts) {
  if (opts.rehearsal) return "User-agent: *\nDisallow: /\n";
  return "User-agent: *\nDisallow: /admin\nDisallow: /qa/\n";
}

export function buildProductionSite(root, sha, output, options) {
  const opts = productionOptions(options);
  checkSource(root, sha);
  const { files, manifest } = publicAssets(root, sha);
  checkServer(files, opts.api);
  for (const page of [...PAGES, ...LANDINGS]) {
    const html = blob(root, sha, page);
    checkPage(html, page, opts);
    files.set(page, html);
  }
  files.set(NOT_FOUND, blob(root, sha, NOT_FOUND));
  files.set(DATA, blob(root, sha, DATA));
  // As committed, so the deployed bytes can be checked against it (tests/helpers/live-release.mjs)
  files.set("qa/asset-manifest.json", blob(root, sha, "qa/asset-manifest.json"));
  for (const path of LANDING_IMAGES) files.set(path, blobBytes(root, sha, path));
  for (const [path, content] of appFiles(root, sha)) files.set(path, content);
  const mode = opts.rehearsal ? "production-rehearsal" : "production";
  files.set("release.json", JSON.stringify({ sourceSha: sha, mode, site: opts.site, api: opts.api, assets: Object.keys(manifest).length }, null, 2) + "\n");
  files.set("robots.txt", productionRobots(opts));
  files.set("_headers", productionHeaders(sha, opts.rehearsal));
  const host = new URL(opts.site).host;
  writeRelease(output, files, { name: opts.name, compatibility_date: "2026-11-26", workers_dev: false, preview_urls: false, routes: [{ pattern: host, custom_domain: true }], assets: { directory: "./public", html_handling: "auto-trailing-slash", not_found_handling: "404-page" } });
  return { sourceSha: sha, mode, files: files.size, assets: Object.keys(manifest).length };
}

/** `[--production --site <origin> --api <origin> [--rehearsal] [--name <worker>]] <sha> <output>` */
export function parseArgs(argv) {
  const rest = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--production") options.mode = "production";
    else if (arg === "--rehearsal") options.rehearsal = true;
    else if (arg === "--site" || arg === "--api" || arg === "--name") options[arg.slice(2)] = argv[++i];
    else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else rest.push(arg);
  }
  if (rest.length !== 2) throw new Error("Usage: node qa/build-cloudflare-site.mjs [--production --site <origin> --api <origin> [--rehearsal]] <exact-main-sha> <new-output-directory>");
  if (options.mode !== "production" && (options.site || options.api || options.rehearsal || options.name)) throw new Error("--site, --api, --rehearsal and --name need --production");
  return { sha: rest[0], output: rest[1], options };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  try {
    const { sha, output, options } = parseArgs(process.argv.slice(2));
    console.log(JSON.stringify(buildCloudflareSite(root, sha, resolve(output), options)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
