// The copy of the app published as a Claude artifact (qa/build-artifact.mjs,
// docs/67-CLAUDE-ARTIFACT-APP.md). Claude wraps the file in its own skeleton,
// shows it in a frame on its own origin, refuses files from other sites and
// has answered files published beside a page with 403 on iPad Safari. So the
// build must write one self-contained page: title first, the website's lost
// <html>/<body> attributes carried in JSON, every script inlined in the
// website's order, the frame guard (and nothing else) dropped, the backend
// closed. Each test below models the right page and the wrong one: a fixture
// repository proves what the build does with known input, the negative cases
// prove it refuses drift instead of publishing it, and the last tests build
// the real HEAD commit.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import {
  APP_NAME,
  FOOTER_MARKUP,
  HOST_TEXT,
  LIMITS,
  LIMIT_KEYS,
  CAPABILITIES,
  HOST_FILES,
  SITE,
  artifactPage,
  buildClaudeArtifact,
  exactCommit,
  bundlePage,
  checkLimits,
  gzipBytes,
  dropMarked,
  inlineAssets,
  localRefs,
  maskComments,
  noticeMarkup,
  splitDocument
} from "../../qa/build-artifact.mjs";

const ROOT = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), "utf8");
const sha16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

const API = "https://vocal-studio-entitlements.vocalstudio-pe.workers.dev";
const CONFIG = `window.VT_BILLING_CONFIG = {verification:{apiBaseUrl: "${API}",required:true},demoUnlockEnabled:false};`;
const BOOT = [
  "window.bootBefore = true;",
  "// claude-artifact:drop-start frame-guard",
  "window.frameGuardRan = true;",
  "// claude-artifact:drop-end frame-guard",
  "window.bootAfter = true;",
  ""
].join("\n");
const INDEX = `<!doctype html>
<!-- A note about the <head> and <body> tags, and a stale <title>Old</title> -->
<html lang="es" class="no-js" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'self'" />
<title data-en="English title">Título del sitio</title>
<link rel="alternate" hreflang="en" href="${SITE}?lang=en" />
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><text y='.9em'>🎤</text></svg>" />
<script src="js/boot-head.js?v=1"></script>
<link rel="stylesheet" href="css/styles.css?v=2" />
<link rel="preload" href="js/app.js?v=3" as="script" />
</head>
<body class="home" data-view="start">
<!-- <script src="js/never.js"></script> is only prose -->
<a href="guide.html#plan" class="link">Guide</a>
<footer class="app-footer"><p><span data-i18n="footer.rest">resto</span> Pie</p><!-- </footer> in a note --></footer>
<script src="js/billing-config.js?v=original"></script>
<script>window.VT_REGION_REQUIRED = true;</script>
<script src="js/app.js?v=3"></script>
</body>
</html>
`;

/** A repository with one commit holding a small app shaped like the real one; `edit` changes files before the commit. */
function fixture(edit = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "vocal-artifact-"));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  const put = (path, content) => {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), content);
  };
  const assets = {
    "js/billing-config.js": CONFIG,
    "js/boot-head.js": BOOT,
    "js/app.js": "window.appRan = (window.appRan || 0) + 1;",
    "css/styles.css": "body { color: white; }"
  };
  const files = { "index.html": INDEX, "js/artifact-host.js": "window.hostRan = true;", "css/artifact-host.css": ":root { color-scheme: dark; }" };
  edit({ files, assets });
  // Written after the edit, with the manifest from the same assets: a changed asset is committed as changed
  for (const [path, content] of Object.entries({ ...assets, ...files })) put(path, content);
  const manifest = Object.fromEntries(Object.entries(assets).map(([path, text]) => [path, { v: "1", sha: sha16(text) }]));
  put("qa/asset-manifest.json", JSON.stringify(manifest));
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "commit", "-qm", "source");
  const sha = git("rev-parse", "HEAD").trim();
  put(".env", "must not publish untracked secrets");
  put("js/app.js", "window.dirty = true;");
  return { dir, repo, sha, output: join(dir, "out", "artifact") };
}

/** The page's markup with each inline script and style body blanked: what is left is the page's own tags. */
const markupOf = (page) => page.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, "$1$2").replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, "$1$2");
/** Each inline script, by the file it came from (its sourceURL), in page order. */
const scriptsOf = (page) => [...page.matchAll(/<script>\n([\s\S]*?)\n\/\/# sourceURL=(\S+)\n<\/script>/g)].map((m) => ({ path: m[2], text: m[1] }));

test("one self-contained page: title first, no skeleton, every file inlined in the website's order, backend closed", () => {
  const f = fixture();
  try {
    const result = buildClaudeArtifact(f.repo, f.sha, f.output);
    assert.equal(result.sourceSha, f.sha);
    assert.deepEqual(readdirSync(f.output).sort(), ["artifact-release.json", "index.html"], "one page and its record, no files beside it");
    const page = readFileSync(join(f.output, "index.html"), "utf8");
    const markup = markupOf(page);
    assert.match(page, /^<title>Vocal Studio<\/title>\n/, "the title opens the page and names the app, with no other language's text to swap in");
    assert.doesNotMatch(markup, /<!doctype|<html\b|<\/?head\b|<\/?body\b/i, "Claude's skeleton is the only skeleton");
    assert.doesNotMatch(markup, /Content-Security-Policy|charset=|name="viewport"|hreflang|rel="preload"/i);
    assert.doesNotMatch(markup, /<!--/, "the maintainers' notes stay on the website");
    // A ">" inside a quoted value (the emoji icon's SVG) ends no tag: nothing of it is left on the page
    assert.doesNotMatch(markup, /🎤|<\/svg>|^" \/>/m);
    assert.deepEqual(localRefs(markup), [], "nothing is loaded as a file");
    assert.deepEqual(
      scriptsOf(page).map((s) => s.path),
      ["js/artifact-host.js", "js/boot-head.js", "js/billing-config.js", "js/app.js"],
      "the host first, then the website's order"
    );
    assert.equal((page.match(/sourceURL=js\/app\.js\n/g) || []).length, 1, "a preloaded and loaded script is inlined once");
    assert.match(page, /<style>\nbody \{ color: white; \}\n\/\*# sourceURL=css\/styles\.css \*\/\n<\/style>/);
    assert.ok(page.indexOf("sourceURL=css/artifact-host.css") > page.indexOf("sourceURL=css/styles.css"), "the host stylesheet comes after the app's and wins a tie");
    assert.match(page, /<script>window\.VT_REGION_REQUIRED = true;<\/script>/, "the page's own inline script is kept as it is");
    assert.doesNotMatch(page, /window\.dirty|untracked/, "only the commit is published");

    const shell = JSON.parse(page.match(/<script type="application\/json" id="vt-artifact-shell">([^<]*)<\/script>/)[1]);
    assert.deepEqual(shell.html, { lang: "es", class: "no-js", "data-theme": "dark" });
    assert.deepEqual(shell.body, { class: "home", "data-view": "start" });
    assert.equal(shell.source, f.sha);
    assert.equal(shell.site, SITE);
    assert.match(page, /<script type="application\/json" id="claude-artifacts-manifest">\{"permissions": \[\]\}<\/script>/);

    const scripts = Object.fromEntries(scriptsOf(page).map((s) => [s.path, s.text]));
    const ctx = { window: {} };
    vm.runInNewContext(scripts["js/billing-config.js"], ctx);
    assert.equal(ctx.window.VT_BILLING_CONFIG.verification.apiBaseUrl, "", "no account, purchase or sync backend");
    assert.equal(ctx.window.VT_BILLING_CONFIG.verification.required, true, "signature checks untouched");
    const boot = { window: {} };
    vm.runInNewContext(scripts["js/boot-head.js"], boot);
    assert.deepEqual(boot.window, { bootBefore: true, bootAfter: true }, "the frame guard, and only it, is gone");

    // Left as the website writes it: the app points it at the reader's language, and js/artifact-host.js sends it to the website as it is followed
    assert.match(page, /<a href="guide\.html#plan" class="link">Guide<\/a>/);
    // What this copy cannot do: a closed sheet first in the body (the host opens it), and the way back at the footer's end
    const sheet = page.match(/<dialog id="vt-host-notice"[^>]*>[\s\S]*?<\/dialog>/);
    assert.ok(sheet, "the sheet is in the page");
    assert.doesNotMatch(sheet[0].match(/^<dialog[^>]*>/)[0], /\sopen\b/, "closed until the host opens it as a modal");
    assert.deepEqual([...sheet[0].matchAll(/<li data-i18n="([^"]+)"/g)].map((m) => m[1]), LIMIT_KEYS);
    // The footer's "and in your account" is untrue here: its key is swapped for this copy's own
    assert.match(page, /<span data-i18n="host\.footerRest">resto<\/span>/);
    assert.doesNotMatch(page, /data-i18n="footer\.rest"/);
    assert.match(page, new RegExp(`Pie</p>${FOOTER_MARKUP.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\n</footer>`), "the footer's button, once, at the footer's end");
    assert.equal(page.split('id="vt-host-notice-open"').length, 2);
    const record = JSON.parse(readFileSync(join(f.output, "artifact-release.json"), "utf8"));
    assert.deepEqual(record.capabilities, CAPABILITIES);
    assert.deepEqual(CAPABILITIES, { desktop: {}, downloads: true }, "what a reachable feature uses, and no microphone the contract refuses");
    assert.equal(record.page.sha256, createHash("sha256").update(page).digest("hex"));
    assert.equal(record.accounts || record.payments || record.sync, false);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("drift the build cannot carry safely fails before anything is written, each for its own reason", () => {
  // Each case names the refusal it must meet: a case refused for another reason (a stale manifest) would
  // stay green with its own check gone.
  const cases = {
    "no CSP <meta> to drop": [({ files }) => {
      files["index.html"] = INDEX.replace(/<meta http-equiv[^>]*>\n/, "");
    }, /no CSP <meta> to drop/],
    "the frame guard markers are gone": [({ assets }) => {
      assets["js/boot-head.js"] = "window.frameGuardRan = true;\n";
    }, /the frame-guard block to drop is missing/],
    "unpaired drop markers": [({ assets }) => {
      assets["js/boot-head.js"] = BOOT.replace("// claude-artifact:drop-end frame-guard\n", "");
    }, /markers do not pair up/],
    "a deferred script": [({ files }) => {
      files["index.html"] = INDEX.replace('<script src="js/app.js?v=3">', '<script defer src="js/app.js?v=3">');
    }, /carries defer/],
    "a script from another site": [({ files }) => {
      files["index.html"] = INDEX.replace('<script src="js/app.js?v=3">', '<script src="https://cdn.example/app.js">');
    }, /from outside the page/],
    "a script that would close the inline element": [({ assets }) => {
      assets["js/app.js"] = 'document.write("</script>");';
    }, /js\/app\.js holds "<\/script"/],
    "a script that would open a comment the page never closes": [({ assets }) => {
      assets["js/app.js"] = 'var s = "<!--";';
    }, /js\/app\.js holds "<\/script" or "<!--"/],
    "a stylesheet that closes the inline element": [({ assets }) => {
      assets["css/styles.css"] = "a::after { content: '</style>'; }";
    }, /css\/styles\.css holds "<\/style"/],
    "a stylesheet that imports another": [({ assets }) => {
      assets["css/styles.css"] = '@import "more.css";';
    }, /imports another stylesheet/],
    "a script outside the asset manifest": [({ files }) => {
      files["index.html"] = INDEX.replace('<script src="js/app.js?v=3">', '<script src="js/unlisted.js">');
    }, /js\/unlisted\.js, which is not a committed asset/],
    "a file reference the build does not inline (modulepreload)": [({ files }) => {
      files["index.html"] = INDEX.replace("</head>", '<link rel="modulepreload" href="js/app.js" />\n</head>');
    }, /still loads js\/app\.js as files/],
    "a page without the host files": [({ files }) => {
      delete files["js/artifact-host.js"];
    }, /js\/artifact-host\.js/],
    "two <body> tags in markup": [({ files }) => {
      files["index.html"] = INDEX.replace("</body>", "</body><body>");
    }, /exactly one <body> tag, found 2/],
    "no footer for the way back to the list": [({ files }) => {
      files["index.html"] = INDEX.replace("</footer>\n", "</div>\n");
    }, /exactly one <\/footer> in index\.html's body, found 0/],
    "the footer sentence this copy rewrites is gone": [({ files }) => {
      files["index.html"] = INDEX.replace(' data-i18n="footer.rest"', "");
    }, /data-i18n="footer\.rest" in index\.html's body, found 0/],
    "two footers": [({ files }) => {
      files["index.html"] = INDEX.replace("</footer>\n", "</footer>\n<footer></footer>\n");
    }, /exactly one <\/footer> in index\.html's body, found 2/],
    "a script a loader fetches later from a <template>": [({ files }) => {
      files["index.html"] = INDEX.replace("</body>", '<template id="vt-lazy-practice"><script src="js/app.js?v=3"></script></template>\n</body>');
    }, /a <template> holds js\/app\.js, which a loader would fetch as a file later/]
  };
  for (const [name, [change, reason]] of Object.entries(cases)) {
    const f = fixture(change);
    try {
      assert.throws(() => buildClaudeArtifact(f.repo, f.sha, f.output), reason, name);
      assert.equal(existsSync(f.output), false, `${name}: nothing written`);
    } finally {
      rmSync(f.dir, { recursive: true, force: true });
    }
  }
  // Control: the fixture as it is builds
  const ok = fixture();
  try {
    assert.doesNotThrow(() => buildClaudeArtifact(ok.repo, ok.sha, ok.output));
  } finally {
    rmSync(ok.dir, { recursive: true, force: true });
  }
});

test("an inexact commit or an existing output directory is refused, and the directory is left as it was", () => {
  const f = fixture();
  try {
    assert.throws(() => buildClaudeArtifact(f.repo, "HEAD", f.output), /exact 40-character/);
    // Forty hex characters that git would also read, but that name no commit: the record would point nowhere
    const git = (...args) => execFileSync("git", args, { cwd: f.repo, encoding: "utf8" }).trim();
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "tag", "-a", "v1", "-m", "release");
    const tree = git("rev-parse", `${f.sha}^{tree}`);
    const tag = git("rev-parse", "v1");
    assert.equal(git("rev-parse", "v1^{commit}"), f.sha, "control: the tag object peels to the commit, so only an exact check refuses it");
    for (const id of [tree, tag, "f".repeat(40), f.sha.toUpperCase()]) {
      assert.match(id, /^[a-fA-F0-9]{40}$/);
      assert.throws(() => buildClaudeArtifact(f.repo, id, f.output), /exact 40-character source commit/, `${id} is not the commit`);
    }
    assert.equal(existsSync(f.output), false, "nothing is written for a refused id");
    // Control: the commit itself passes the same check
    assert.doesNotThrow(() => exactCommit(f.repo, f.sha));
    mkdirSync(f.output, { recursive: true });
    writeFileSync(join(f.output, "keep.txt"), "operator data");
    assert.throws(() => buildClaudeArtifact(f.repo, f.sha, f.output), /EEXIST/);
    assert.deepEqual(readdirSync(f.output), ["keep.txt"]);
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("tags inside comments are prose: they neither split the page nor get inlined", () => {
  const masked = maskComments("<!-- <head> --><head></head>");
  assert.equal(masked.length, "<!-- <head> --><head></head>".length, "offsets are kept");
  assert.doesNotMatch(masked.slice(0, 15), /<head>/);
  const doc = splitDocument(INDEX);
  assert.match(doc.head, /<title data-en/);
  assert.deepEqual(doc.bodyAttrs, { class: "home", "data-view": "start" });
  const { page, inlined } = inlineAssets('<!-- <script src="js/never.js"></script> --><script src="js/a.js"></script>', (p) => (p === "js/a.js" ? "a()" : undefined));
  assert.deepEqual(inlined, ["js/a.js"]);
  assert.match(page, /^<!-- <script src="js\/never\.js"><\/script> --><script>\na\(\)\n\/\/# sourceURL=js\/a\.js\n<\/script>$/);
});

test("the published name opens the page, fits 8 KB and is plain ASCII, or the publish is refused", () => {
  const body = "<p>x</p>";
  assert.doesNotThrow(() => checkLimits(`<title>${APP_NAME}</title>${body}`));
  assert.throws(() => checkLimits(`${" ".repeat(8 * 1024)}<title>${APP_NAME}</title>`), /first 8 KB/);
  // anthropics/claude-code#112730: an installed app with a non-ASCII name never opens on macOS.
  assert.throws(() => checkLimits("<title>Técnica Vocal</title>"), /plain ASCII/);
  assert.throws(() => checkLimits("<title></title>"), /plain ASCII/);
  assert.throws(() => checkLimits(`<title>${"x".repeat(51)}</title>`), /1-50/);
  assert.throws(() => checkLimits(`<title>${APP_NAME}</title>${"x".repeat(16 * 1024 * 1024)}`), /over 16 MB/);
});

test("dropMarked removes exactly the named block and nothing around it", () => {
  const { text, dropped } = dropMarked(BOOT, "boot", ["frame-guard"]);
  assert.equal(text, "window.bootBefore = true;\nwindow.bootAfter = true;\n");
  assert.deepEqual(dropped, ["frame-guard"]);
  assert.throws(() => dropMarked("x\n", "boot", ["frame-guard"]), /frame-guard block to drop is missing/);
});

/* —— The real app —— */

const head = (() => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
})();

test("the real HEAD commit builds: every script the website loads is inlined once, in order, after the host", () => {
  assert.match(head, /^[a-f0-9]{40}$/, "a committed checkout to build from");
  const { page, inlined } = bundlePage(fileURLToPath(ROOT), head);
  const website = execFileSync("git", ["show", `${head}:index.html`], { cwd: ROOT, encoding: "utf8", maxBuffer: 16 << 20 });
  const expected = ["js/artifact-host.js", ...localRefs(website).filter((p) => p.endsWith(".js") || p.endsWith(".css"))];
  const order = (paths) => paths.filter((p) => p.endsWith(".js"));
  assert.deepEqual(order(inlined.map((x) => x.path)), order([...new Set(expected)]), "scripts in the website's order");
  assert.ok(inlined.some((x) => x.path === "css/artifact-host.css"));
  assert.equal(new Set(inlined.map((x) => x.path)).size, inlined.length, "nothing inlined twice");
  assert.ok(Buffer.byteLength(page) < 16 * 1024 * 1024);
  assert.match(page, /^<title>Vocal Studio<\/title>/);
  const markup = markupOf(page);
  assert.deepEqual(localRefs(markup), []);
  assert.doesNotMatch(markup, /<script\b[^>]*\bsrc=/i, "no script loads from anywhere");
  assert.doesNotMatch(markup, /http-equiv="Content-Security-Policy"/i);
  const scripts = Object.fromEntries(scriptsOf(page).map((s) => [s.path, s.text]));
  assert.doesNotMatch(scripts["js/boot-head.js"], /function framed\(/, "the frame guard is gone from the artifact");
  assert.match(read("js/boot-head.js"), /function framed\(/, "and stays on the website");
  assert.doesNotMatch(scripts["js/billing-config.js"], new RegExp(API.replace(/\./g, "\\.")), "the backend is closed");
});

test("the page's weight is a ratchet: today's page fits, a planted extra script is refused, and a page well under asks for a lower budget", () => {
  const { page } = bundlePage(fileURLToPath(ROOT), head);
  const gz = gzipBytes(page);
  assert.ok(gz <= LIMITS.gzipBytes, `${gz} bytes gzipped fits ${LIMITS.gzipBytes}`);
  // Ratchet: once the page is 100 KB under, the budget comes down to it
  assert.ok(LIMITS.gzipBytes - gz <= 100_000, `the page is ${gz} bytes gzipped: lower LIMITS.gzipBytes to at most ${gz + 50_000}`);
  // A script the size of a small library (120 KB that gzip cannot shrink) is refused
  const planted = page + `<script>window.extra = "${randomBytes(90_000).toString("base64")}";</script>`;
  assert.ok(gzipBytes(planted) > LIMITS.gzipBytes, "control: the planted script is over the budget");
  assert.throws(() => checkLimits(planted), /over its budget/);
  assert.doesNotThrow(() => checkLimits(page));
});

test("the website never loads the host files, and the host stylesheet only names what the page has", () => {
  const website = read("index.html");
  for (const file of HOST_FILES) assert.ok(!website.includes(file), `${file} is the artifact's alone`);
  const css = read("css/artifact-host.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const page = website + noticeMarkup(SITE) + FOOTER_MARKUP;
  const ids = [...new Set([...css.matchAll(/#([a-z][\w-]*)/gi)].map((m) => m[1]))];
  const classes = [...new Set([...css.matchAll(/\.([a-z][\w-]*)/gi)].map((m) => m[1]))].filter((c) => !c.startsWith("vt-host-") && c !== "btn");
  assert.ok(ids.length >= 4, "the selectors were found");
  for (const id of ids) assert.match(page, new RegExp(`id="${id}"`), `#${id} is in index.html`);
  // A class is in the markup, or one the app's scripts set (view-exercise, visible)
  const scripts = ["js/app.js", "js/session.js", "js/session-sets.js", "js/site-layout.js"].map(read).join("\n");
  for (const c of classes) assert.ok(new RegExp(`class="[^"]*\\b${c}\\b`).test(page) || new RegExp(`["'\`]${c}["'\`]`).test(scripts), `.${c} is in index.html or set by the app`);
});

test("every word the host adds is in both languages", () => {
  const win = {};
  vm.runInNewContext(read("js/i18n.js"), {
    window: win,
    document: { documentElement: {}, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { language: "es" },
    console
  });
  const keys = new Set([...(noticeMarkup(SITE) + FOOTER_MARKUP).matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]));
  for (const [, to] of HOST_TEXT) keys.add(to);
  for (const m of read("js/artifact-host.js").matchAll(/\bt\("([^"]+)"/g)) keys.add(m[1]);
  for (const m of read("js/app.js").matchAll(/["'`](mic\.host\.[\w.]+)["'`]/g)) keys.add(m[1]);
  ["mic.host.none", "mic.host.partial", "mic.host.site", "pricing.toast.exportNotSaved"].forEach((k) => keys.add(k));
  assert.ok(keys.size >= 10);
  for (const lang of ["es", "en"]) {
    for (const key of keys) assert.equal(typeof win.VTI18n.strings[lang][key], "string", `${lang}: ${key}`);
  }
});

test("the list of limits reads the same before and after the app's i18n runs, and its trial is the one the config gives", () => {
  const win = {};
  vm.runInNewContext(read("js/i18n.js"), {
    window: win,
    document: { documentElement: {}, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {} },
    navigator: { language: "es" },
    console
  });
  const markup = noticeMarkup(SITE) + FOOTER_MARKUP;
  const shown = [...markup.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]);
  assert.equal(shown.length, LIMIT_KEYS.length + 6, "every labelled element was read");
  for (const [key, text] of shown) assert.equal(text, win.VTI18n.strings.es[key], `${key}: the markup's Spanish is js/i18n.js's`);
  // Pro "only as a 7-day trial": the number the build's billing config carries
  const cfg = { window: {} };
  vm.runInNewContext(read("js/billing-config.js"), cfg);
  const days = cfg.window.VT_BILLING_CONFIG.freeTrialDays;
  assert.match(win.VTI18n.strings.es["host.limitAccounts"], new RegExp(`prueba de ${days} días`));
  assert.match(win.VTI18n.strings.en["host.limitAccounts"], new RegExp(`${days}-day trial`));
});

test("artifactPage names the app even when the website's title changes", () => {
  const page = artifactPage(INDEX.replace("Título del sitio", "Otro título"));
  assert.match(page, /^<title>Vocal Studio<\/title>/);
});
