import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildCloudflareSite, parseArgs } from "../../qa/build-cloudflare-site.mjs";

// A PNG signature and bytes that are not valid UTF-8 (0x89, 0xff, 0xfe): published as they are, or the icon is broken
const ICON_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x80]);

function fixture(edit = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "vocal-static-"));
  const repo = join(dir, "repo"); mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  const put = (path, content) => { mkdirSync(join(repo, path, ".."), { recursive: true }); writeFileSync(join(repo, path), content); };
  const config = 'window.VT_BILLING_CONFIG = {verification:{apiBaseUrl: "https://api.arialto.com",required:true},demoUnlockEnabled:false};';
  const manifest = { "js/billing-config.js": { v: "original", sha: createHash("sha256").update(config).digest("hex").slice(0, 16) } };
  put("js/billing-config.js", config);
  put("js/auth-users.generated.js", "window.fixtureGenerated = true;");
  manifest["js/auth-users.generated.js"] = { v: "generated", sha: createHash("sha256").update("window.fixtureGenerated = true;").digest("hex").slice(0, 16) };
  for (const page of ["index.html", "guide.html", "privacy.html", "terms.html", "libro-de-reclamaciones.html", "admin.html", "qa/index.html"]) {
    put(page, '<!doctype html><html><body><script src="js/billing-config.js?v=original"></script></body></html>');
  }
  put("data/technical-coaching-protocol.v1.json", "{}");
  // The app's manifest and its icons (bytes that are not UTF-8, so a text read would change them)
  put("manifest.webmanifest", JSON.stringify({ icons: [{ src: "icons/icon-192.png" }] }));
  put("icons/icon-192.png", ICON_BYTES);
  put("icons/apple-touch-icon.png", ICON_BYTES);
  put("404.html", "<!doctype html><html><body>no such page</body></html>");
  put("workers/private.json", "must not publish tracked server files");
  for (const landing of ["voz", "voice"]) {
    put(`${landing}/index.html`, '<!doctype html><html><body><a href="../">app</a></body></html>');
    put(`${landing}/og.png`, ICON_BYTES);
  }
  edit({ put, manifest });
  put("qa/asset-manifest.json", JSON.stringify(manifest));
  git("add", "."); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "-qm", "source");
  const sha = git("rev-parse", "HEAD").trim();
  put(".env", "must not publish untracked secrets");
  put("js/billing-config.js", "dirty working copy must not publish");
  return { dir, repo, sha, output: join(dir, "release") };
}

test("static package uses committed content, closes accounts, preserves signature checks and excludes private files", () => {
  const f = fixture();
  try {
    const result = buildCloudflareSite(f.repo, f.sha, f.output);
    const get = (p) => readFileSync(join(f.output, "public", p), "utf8");
    assert.equal(result.sourceSha, f.sha);
    assert.equal(get("js/auth-users.generated.js"), "window.fixtureGenerated = true;");
    const context = { window: {} }; vm.runInNewContext(get("js/billing-config.js"), context);
    assert.equal(context.window.VT_BILLING_CONFIG.verification.apiBaseUrl, "");
    assert.equal(context.window.VT_BILLING_CONFIG.verification.required, true);
    assert.equal(context.window.VT_BILLING_CONFIG.demoUnlockEnabled, false);
    assert.match(get("index.html"), /Local practice preview/);
    assert.match(get("index.html"), /Vista previa/);
    const m = JSON.parse(get("qa/asset-manifest.json"))["js/billing-config.js"];
    assert.equal(m.sha, createHash("sha256").update(get("js/billing-config.js")).digest("hex").slice(0, 16));
    assert.match(get("index.html"), new RegExp("billing-config.js\\?v=" + m.v));
    assert.notEqual(m.v, "original");
    assert.deepEqual(readdirSync(f.output).sort(), ["public", "wrangler.json"]);
    assert.ok(!readdirSync(join(f.output, "public")).includes("workers"));
    assert.ok(!readdirSync(join(f.output, "public")).includes(".env"));
    assert.equal(JSON.parse(readFileSync(join(f.output, "wrangler.json"))).assets.not_found_handling, "none");
    assert.match(get("_headers"), /noindex/);
    assert.match(get("_headers"), /connect-src 'self';/);
    assert.match(get("_headers"), /frame-src 'none';/);
    assert.equal(JSON.parse(get("release.json")).accounts, false);
    assert.ok(readFileSync(join(f.output, "public", "icons/icon-192.png")).equals(ICON_BYTES), "the manifest's icon, byte for byte");
    assert.ok(readFileSync(join(f.output, "public", "icons/apple-touch-icon.png")).equals(ICON_BYTES), "the page's touch icon, byte for byte");
    assert.match(get("manifest.webmanifest"), /icon-192/);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("future unsafe manifest paths and stale content fail before output exists", () => {
  const cases = [
    ({ manifest }) => { manifest["workers/private.json"] = { v: "1", sha: createHash("sha256").update("must not publish tracked server files").digest("hex").slice(0, 16) }; },
    ({ manifest }) => { manifest["../.env"] = { v: "1", sha: "0".repeat(16) }; },
    ({ manifest }) => { manifest["js/billing-config.js"].sha = "0".repeat(16); },
    ({ put }) => { put("index.html", "no body after upstream drift"); }
  ];
  for (const change of cases) {
    const f = fixture(change);
    try { assert.throws(() => buildCloudflareSite(f.repo, f.sha, f.output), /Static release:/); }
    finally { rmSync(f.dir, { recursive: true, force: true }); }
  }
});

test("ambiguous source and existing output are refused without overwriting data", () => {
  const f = fixture();
  try {
    assert.throws(() => buildCloudflareSite(f.repo, "main", f.output), /exact.*source commit/);
    mkdirSync(f.output); writeFileSync(join(f.output, "keep"), "operator data");
    assert.throws(() => buildCloudflareSite(f.repo, f.sha, f.output), /EEXIST/);
    assert.equal(readFileSync(join(f.output, "keep"), "utf8"), "operator data");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

// The production package (docs/55, "Production on the app's own domain")
const SITE = "https://arialto.com";
const API = "https://api.arialto.com";
const OLD_API = "https://vocal-studio-entitlements.vocal-studio.workers.dev";
const PAGES = ["index.html", "guide.html", "privacy.html", "terms.html", "libro-de-reclamaciones.html", "admin.html", "qa/index.html", "voz/index.html", "voice/index.html"];

/** A page as a commit ready for the domain has it: its policy reaches `api`, its own links name `site`. */
function readyPage(api = API, site = SITE) {
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' ${api} https://accounts.google.com/gsi/; object-src 'none'" />` +
    `<link rel="canonical" href="${site}/voz/" /><link rel="alternate" hreflang="es" href="${site}/?lang=es" />` +
    `<meta property="og:image" content="${site}/voz/og.png" /></head><body><script src="js/billing-config.js?v=original"></script></body></html>`;
}

/** A fixture whose commit names `api` in its config and every page, with `pageEdit` applied last. */
function readyFixture({ api = API, site = SITE, pageEdit = () => {} } = {}) {
  return fixture(({ put, manifest }) => {
    const config = `window.VT_BILLING_CONFIG = {verification:{apiBaseUrl: "${api}",required:true},demoUnlockEnabled:false};`;
    put("js/billing-config.js", config);
    manifest["js/billing-config.js"] = { v: "original", sha: createHash("sha256").update(config).digest("hex").slice(0, 16) };
    for (const page of PAGES) put(page, readyPage(api, site));
    pageEdit(put);
  });
}

const committed = (f, path) => execFileSync("git", ["show", `${f.sha}:${path}`], { cwd: f.repo });

test("production package: the commit's files byte for byte, the server it names, and only headers, robots and the config added", () => {
  const f = readyFixture();
  try {
    const result = buildCloudflareSite(f.repo, f.sha, f.output, { mode: "production", site: SITE, api: API });
    assert.equal(result.mode, "production");
    const out = (p) => readFileSync(join(f.output, "public", p));
    for (const path of [...PAGES, "404.html", "js/billing-config.js", "js/auth-users.generated.js", "qa/asset-manifest.json", "voz/og.png", "voice/og.png", "icons/icon-192.png"]) {
      assert.ok(out(path).equals(committed(f, path)), `${path} is published as committed`);
    }
    assert.ok(!readdirSync(join(f.output, "public")).includes("workers"));
    assert.ok(!readdirSync(join(f.output, "public")).includes(".env"));
    const headers = out("_headers").toString();
    const all = headers.split("\n/admin*")[0];
    assert.match(all, /^\/\*\n/);
    assert.match(all, /Strict-Transport-Security: max-age=31536000; includeSubDomains/);
    assert.match(all, /Content-Security-Policy: frame-ancestors 'none'/);
    assert.match(all, /Cross-Origin-Opener-Policy: same-origin-allow-popups/);
    assert.match(all, /Permissions-Policy: microphone=\(self\)/);
    assert.doesNotMatch(all, /noindex/, "the app itself is meant to be found");
    assert.match(headers, /\/admin\*\n  X-Robots-Tag: noindex/);
    assert.match(headers, /\/qa\/\*\n  X-Robots-Tag: noindex/);
    assert.doesNotMatch(out("robots.txt").toString(), /Disallow: \/\n/);
    const release = JSON.parse(out("release.json"));
    assert.deepEqual([release.sourceSha, release.site, release.api], [f.sha, SITE, API]);
    const wrangler = JSON.parse(readFileSync(join(f.output, "wrangler.json")));
    assert.deepEqual(wrangler.routes, [{ pattern: "arialto.com", custom_domain: true }]);
    assert.equal(wrangler.workers_dev, false, "no second public copy at a workers.dev address");
    assert.equal(wrangler.assets.not_found_handling, "404-page", "an unknown address answers the page, not the browser's blank error");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("production refuses a commit that calls another server, a page that cannot reach it, or a page that names another address as its own", () => {
  const cases = [
    ["the commit calls the old server", readyFixture({ api: OLD_API }), /does not name the server https:\/\/api\.arialto\.com/],
    ["a page's policy cannot reach the server", readyFixture({ pageEdit: (put) => put("terms.html", readyPage(OLD_API)) }), /terms\.html's content security policy/],
    ["a page has no policy", readyFixture({ pageEdit: (put) => put("guide.html", "<!doctype html><html><body></body></html>") }), /guide\.html's content security policy/],
    ["a landing page names the GitHub address", readyFixture({ pageEdit: (put) => put("voz/index.html", readyPage(API, "https://pillb.github.io/vocal-singing-training")) }), /voz\/index\.html names https:\/\/pillb\.github\.io/],
    ["a look-alike host", readyFixture({ pageEdit: (put) => put("index.html", readyPage(API, "https://arialto.com.evil.example")) }), /index\.html names https:\/\/arialto\.com\.evil/],
    // The same links written with href first, or in single quotes: still the page's own address
    ["href before rel", readyFixture({ pageEdit: (put) => put("guide.html", readyPage().replace('<link rel="canonical" href="https://arialto.com/voz/" />', "<link href='https://pillb.github.io/vocal-singing-training/guide.html' rel='canonical' />")) }), /guide\.html names https:\/\/pillb\.github\.io/],
    ["a preview address", readyFixture({ pageEdit: (put) => put("voice/index.html", readyPage().replace("</head>", '<meta content="https://pillb.github.io/vocal-singing-training/voice/" property="og:url" /></head>')) }), /voice\/index\.html names https:\/\/pillb\.github\.io/]
  ];
  for (const [label, f, refusal] of cases) {
    try {
      assert.throws(() => buildCloudflareSite(f.repo, f.sha, f.output, { mode: "production", site: SITE, api: API }), refusal, label);
      assert.throws(() => readdirSync(f.output), /ENOENT/, `${label}: nothing is written`);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  }
});

test("a rehearsal may keep the old addresses in its pages, and is then hidden from search engines everywhere", () => {
  const f = readyFixture({ api: OLD_API, site: "https://pillb.github.io/vocal-singing-training" });
  try {
    const result = buildCloudflareSite(f.repo, f.sha, f.output, { mode: "production", rehearsal: true, site: SITE, api: OLD_API });
    assert.equal(result.mode, "production-rehearsal");
    const headers = readFileSync(join(f.output, "public", "_headers"), "utf8");
    assert.match(headers.split("\n/admin*")[0], /X-Robots-Tag: noindex, nofollow/);
    assert.equal(readFileSync(join(f.output, "public", "robots.txt"), "utf8"), "User-agent: *\nDisallow: /\n");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
  // Without --rehearsal the same commit is refused: its pages would tell Google the app lives elsewhere
  const g = readyFixture({ api: OLD_API, site: "https://pillb.github.io/vocal-singing-training" });
  try {
    assert.throws(() => buildCloudflareSite(g.repo, g.sha, g.output, { mode: "production", site: SITE, api: OLD_API }), /as its own address/);
  } finally { rmSync(g.dir, { recursive: true, force: true }); }
});

test("production addresses must be bare https origins of their own", () => {
  const f = readyFixture();
  try {
    for (const [site, api] of [["http://arialto.com", API], ["https://arialto.com/", API], ["https://arialto.com/app", API], [SITE, "https://api.arialto.com:8443"], [SITE, SITE], [undefined, API], ["https://localhost", API]]) {
      assert.throws(() => buildCloudflareSite(f.repo, f.sha, f.output, { mode: "production", site, api }), /Static release:/, `${site} ${api}`);
    }
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
  assert.deepEqual(parseArgs(["--production", "--site", SITE, "--api", API, "--rehearsal", "a".repeat(40), "out"]), { sha: "a".repeat(40), output: "out", options: { mode: "production", site: SITE, api: API, rehearsal: true } });
  assert.deepEqual(parseArgs(["a".repeat(40), "out"]), { sha: "a".repeat(40), output: "out", options: {} });
  assert.throws(() => parseArgs(["--site", SITE, "a".repeat(40), "out"]), /need --production/);
  assert.throws(() => parseArgs(["--production", "--sitee", SITE, "a".repeat(40), "out"]), /Unknown option/);
});

/** Every local src and href in a published page, resolved the way the Worker's html handling serves it. */
function missingLinks(dir, pages) {
  const missing = [];
  for (const page of pages) {
    const html = readFileSync(join(dir, page), "utf8").replace(/<!--[\s\S]*?-->/g, "");
    for (const m of html.matchAll(/\s(?:src|href)="([^"]+)"/g)) {
      if (/^(?:[a-z]+:|#|\/\/)/i.test(m[1]) || m[1].includes("${")) continue;
      const ref = m[1].split("#")[0].split("?")[0];
      let path = posix.normalize(posix.join(posix.dirname(page), ref || "./"));
      if (path === "." || path.endsWith("/")) path = posix.join(path, "index.html");
      const at = join(dir, path);
      const served = existsSync(at) && statSync(at).isFile();
      if (!served && !existsSync(`${at}.html`) && !existsSync(join(at, "index.html"))) missing.push(`${page}: ${m[1]}`);
    }
  }
  return missing;
}

test("main's own commit packages for production with every page's local links served, the landing pages included", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const config = execFileSync("git", ["show", `${sha}:js/billing-config.js`], { cwd: root, encoding: "utf8" });
  const api = config.match(/apiBaseUrl: "(https:\/\/[^"]+)"/)[1];
  const dir = mkdtempSync(join(tmpdir(), "vocal-prod-"));
  try {
    buildCloudflareSite(root, sha, join(dir, "release"), { mode: "production", rehearsal: true, site: SITE, api });
    const pub = join(dir, "release", "public");
    for (const page of PAGES) assert.ok(existsSync(join(pub, page)), `${page} is published`);
    assert.deepEqual(missingLinks(pub, PAGES), []);
    // The lazily loaded bundles are named only inside <template> tags: still local links, still served
    assert.ok(readdirSync(join(pub, "js", "bundles")).includes("practice.js"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
