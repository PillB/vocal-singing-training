// The old address after the move (qa/build-moved-site.mjs, js/moved.js, docs/55 "After the move").
// Goal behaviour: every page the app had at pillb.github.io/vocal-singing-training/ forwards to the
// same page on the new address, keeping the query and the anchor; any other path forwards through
// 404.html; the bridge page and the scripts it runs stay byte for byte; nothing of the app itself is
// published there. The wrong behaviours modelled below: forwarding to the old address itself or to
// another host, losing the query a payment return carries, dropping the canonical, publishing the
// app, and a bridge page whose scripts are missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildMovedSite, forwardPage, newOrigin, BRIDGE, FORWARDER, BASE } from "../../qa/build-moved-site.mjs";
import { PAGES, LANDINGS } from "../../qa/build-cloudflare-site.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");

function files(dir) {
  const out = [];
  const walk = (at) => readdirSync(at).forEach((name) => {
    const path = join(at, name);
    if (statSync(path).isDirectory()) walk(path); else out.push(relative(dir, path));
  });
  walk(dir);
  return out.sort();
}

/** Loads js/moved.js against a page whose meta names `site`, at `href`; returns where it sent the browser. */
function forward(href, site = "https://arialto.com") {
  const sent = [];
  const url = new URL(href);
  const location = { pathname: url.pathname, search: url.search, hash: url.hash, replace: (to) => sent.push(to) };
  const document = { querySelector: (sel) => (sel === 'meta[name="vt-moved-to"]' && site !== null ? { content: site } : null) };
  const window = { location, document };
  vm.runInNewContext(read(FORWARDER), { window, URLSearchParams });
  return { sent, VTMoved: window.VTMoved };
}

test("the new address is the one js/origin-move.js names, and never the old one", () => {
  const site = newOrigin(ROOT);
  assert.equal(site, "https://arialto.com");
  const source = read("js/origin-move.js");
  const old = source.match(/\boldOrigin:\s*"([^"]+)"/)[1];
  assert.notEqual(site, old, "the old address would forward to itself");
  const dir = mkdtempSync(join(tmpdir(), "moved-origin-"));
  try {
    assert.throws(() => newOrigin(dir), /ENOENT/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("every app page becomes a forwarder, any other path forwards through 404.html, and only the bridge is published as it is", () => {
  const dir = mkdtempSync(join(tmpdir(), "moved-site-"));
  const output = join(dir, "site");
  try {
    const result = buildMovedSite(ROOT, output);
    assert.equal(result.site, "https://arialto.com");
    const expected = [...PAGES, ...LANDINGS, "404.html", ...BRIDGE, FORWARDER, ".nojekyll", "qa/asset-manifest.json"].sort();
    assert.deepEqual(files(output), expected, "the old address publishes exactly the forwarders and the bridge");
    for (const page of [...PAGES, ...LANDINGS, "404.html"]) {
      const html = readFileSync(join(output, page), "utf8");
      assert.match(html, /<meta name="vt-moved-to" content="https:\/\/arialto\.com">/, page);
      assert.ok(html.includes(`<script src="${BASE}${FORWARDER}"></script>`), `${page} loads the forwarder from the repository's own path`);
      assert.doesNotMatch(html, /billing-config|bundles\/|apiBaseUrl/, `${page} still carries the app`);
    }
    // Byte for byte: the bridge the new address opens is the tested one
    for (const path of [...BRIDGE, FORWARDER]) assert.ok(readFileSync(join(output, path)).equals(readFileSync(join(ROOT, path))), path);
    // Every script move.html runs is published beside it
    const scripts = [...read("move.html").matchAll(/<script src="([^"?]+)/g)].map((m) => m[1]);
    assert.ok(scripts.length >= 3);
    for (const src of scripts) assert.ok(files(output).includes(src), `move.html loads ${src}, which the old address no longer serves`);
    // The live check reads index.html and every manifest entry at ?v=
    const manifest = JSON.parse(readFileSync(join(output, "qa/asset-manifest.json"), "utf8"));
    assert.deepEqual(Object.keys(manifest).sort(), [...BRIDGE, FORWARDER].filter((p) => p.endsWith(".js")).sort());
    // An output that already holds something is refused and left as it was
    assert.throws(() => buildMovedSite(ROOT, output), /is not empty/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a forwarder names the same page on the new address for search engines and for a browser without scripts", () => {
  const site = "https://arialto.com";
  const guide = forwardPage(site, "guide.html");
  assert.match(guide, /<link rel="canonical" href="https:\/\/arialto\.com\/guide\.html">/);
  assert.match(guide, /<meta http-equiv="refresh" content="0; url=https:\/\/arialto\.com\/guide\.html">/);
  const home = forwardPage(site, "index.html");
  assert.match(home, /<link rel="canonical" href="https:\/\/arialto\.com\/">/, "the home's canonical carries no query");
  assert.match(home, /content="0; url=https:\/\/arialto\.com\/\?from=old">/, "the home tells the new site the visitor came from the old address");
  assert.match(forwardPage(site, "voz/index.html"), /<link rel="canonical" href="https:\/\/arialto\.com\/voz\/">/);
  const missing = forwardPage(site, null);
  assert.doesNotMatch(missing, /rel="canonical"/, "a path that never existed names no page as its copy");
  assert.match(missing, /url=https:\/\/arialto\.com\/\?from=old">/);
  assert.match(guide, /Content-Security-Policy" content="default-src 'none'; script-src 'self';/);
});

test("the forwarder keeps the path, query and anchor, adds from=old on the home only, and never leaves the new host", () => {
  const go = (href) => forward(href).sent;
  assert.deepEqual(go("https://pillb.github.io/vocal-singing-training/guide.html?lang=en#voz"), ["https://arialto.com/guide.html?lang=en#voz"]);
  assert.deepEqual(go("https://pillb.github.io/vocal-singing-training/"), ["https://arialto.com/?from=old"]);
  assert.deepEqual(go("https://pillb.github.io/vocal-singing-training"), ["https://arialto.com/?from=old"]);
  assert.deepEqual(go("https://pillb.github.io/vocal-singing-training/index.html?lang=en"), ["https://arialto.com/?lang=en&from=old"]);
  // A payment that started before the move returns to the old address: its query must arrive whole
  assert.deepEqual(
    go("https://pillb.github.io/vocal-singing-training/?billing=success&plan=pro_monthly&provider=stripe&session_id=cs_test_1"),
    ["https://arialto.com/?billing=success&plan=pro_monthly&provider=stripe&session_id=cs_test_1&from=old"]
  );
  assert.deepEqual(go("https://pillb.github.io/vocal-singing-training/voz/"), ["https://arialto.com/voz/"]);
  assert.deepEqual(go("https://pillb.github.io/vocal-singing-training/docs/55-CLOUDFLARE-FRONTEND.md"), ["https://arialto.com/docs/55-CLOUDFLARE-FRONTEND.md"]);
  // Another project on the same host is not ours: the home, not its path
  assert.deepEqual(go("https://pillb.github.io/vocal-singing-training-old/x.html"), ["https://arialto.com/?from=old"]);
  // A path built to look like another host stays a path on the new one
  for (const to of go("https://pillb.github.io/vocal-singing-training//evil.example/x")) assert.equal(new URL(to).host, "arialto.com");
});

test("a page that names no new address, or a bad one, forwards nowhere", () => {
  for (const site of [null, "", "http://arialto.com", "javascript:alert(1)", "https://arialto.com/path", "https://arialto.com?x=1"]) {
    assert.deepEqual(forward("https://pillb.github.io/vocal-singing-training/guide.html", site).sent, [], String(site));
  }
  assert.equal(typeof forward("https://pillb.github.io/vocal-singing-training/", null).VTMoved.target, "function");
});
