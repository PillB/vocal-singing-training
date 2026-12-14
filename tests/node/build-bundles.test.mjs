// The bundles index.html runs (qa/build-bundles.mjs, qa/bundles.json), judged on what a build must keep true:
//   - every member runs, once, in the order listed, and one that throws as it loads does not stop the ones after it
//     (each separate script did not), reported as the uncaught error it is;
//   - a member that does not parse, or a stylesheet esbuild would have to guess about, fails the build, not the page;
//   - the version a page asks for is the bytes' own hash, so a changed bundle is a new address, and the same sources
//     build the same bytes;
//   - a stale bundle, ?v= or manifest entry is found (drift), on a tree of its own;
//   - the configuration and the page are refused when a member would run twice, not at all, or in the first load's way;
//   - an exercise runtime of one build run on a page of another (a tab opened before a deploy): none of it runs.
// Wrong behaviours each test below turns red on are named in its title.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { END, REPORT, build, buildBundle, buildId, buildMember, bundleBody, bundlePath, configProblems, drift, members, placementProblems, stampOf, stampPage } from "../../qa/build-bundles.mjs";
import { hashOf, main as assetMain } from "../../qa/asset-versions.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");
const CFG = JSON.parse(read("qa/bundles.json"));

/** Run a built script bundle in a fresh context; what its members did and what they reported. */
function runBundle(text, { withReportError = true } = {}) {
  const reported = [];
  const timers = [];
  const window = { ran: [] };
  if (withReportError) window.reportError = (e) => reported.push(e.message);
  const ctx = vm.createContext({ window, setTimeout: (f) => timers.push(f), reportError: window.reportError });
  vm.runInContext(text, ctx);
  return { ran: window.ran, reported, timers };
}

test("a member that throws as it loads is reported, and the members after it still run, in order", async () => {
  const src = { "js/a.js": "window.ran.push('a');", "js/b.js": "window.ran.push('b'); throw new Error('b broke');", "js/c.js": "window.ran.push('c');" };
  const text = await buildBundle({ name: "t", members: Object.keys(src) }, (f) => src[f]);
  const r = runBundle(text);
  assert.deepEqual(r.ran, ["a", "b", "c"]);
  assert.deepEqual(r.reported, ["b broke"], "reported once, as the window's error listeners saw a failing script");
  // Without reportError (Safari before 15.4): thrown from a timer, so it is still an uncaught error
  const old = runBundle(text, { withReportError: false });
  assert.deepEqual(old.ran, ["a", "b", "c"]);
  assert.equal(old.timers.length, 1);
  assert.throws(() => old.timers[0](), /b broke/);
});

test("control: joined without the try/catch, the throwing member stops the ones after it", () => {
  const joined = "window.ran.push('a');\nwindow.ran.push('b'); throw new Error('b broke');\nwindow.ran.push('c');";
  const window = { ran: [] };
  assert.throws(() => vm.runInContext(joined, vm.createContext({ window })), /b broke/);
  assert.deepEqual(window.ran, ["a", "b"], "c never ran: what the isolation is for");
});

test("each member is marked with its file and wrapped as the build says; the marker comments read back the members in order", async () => {
  const js = await buildMember("js/x.js", "var unused = 1; window.x = 2;");
  assert.match(js, /^\/\*! vt:member js\/x\.js \*\/try\{[\s\S]*\n\}catch\(e\)\{/);
  assert.ok(js.endsWith(`}catch(e){${REPORT}}\n`));
  const css = await buildMember("css/x.css", "a { color : red ; }", "css");
  assert.equal(css, "/*! vt:member css/x.css */\na{color:red}\n");
  const text = await buildBundle({ name: "t", members: ["js/a.js", "js/b.js"] }, (f) => `window.ran.push(${JSON.stringify(f)});`);
  assert.deepEqual(members(text).map((m) => m.file), ["js/a.js", "js/b.js"]);
  assert.match(text, /^\/\*! js\/bundles\/t\.js: built by qa\/build-bundles\.mjs from qa\/bundles\.json \(2 members\)/);
});

test("a member that does not parse, a line comment at its end, and a stylesheet esbuild warns about", async () => {
  await assert.rejects(() => buildMember("js/bad.js", "function ( {"), /bad\.js/);
  // A trailing line comment must not swallow the catch: the newline before it ends the comment
  const text = await buildBundle({ name: "t", members: ["js/a.js", "js/b.js"] }, (f) => `window.ran.push(${JSON.stringify(f)}) // ${f}`);
  assert.deepEqual(runBundle(text).ran, ["js/a.js", "js/b.js"]);
  await assert.rejects(() => buildMember("css/bad.css", "a { color: red", "css"), /bad\.css/);
});

test("the shipped bundles: each holds its members, in qa/bundles.json's order, and each member's code is the source minified", async () => {
  for (const b of CFG.bundles) {
    const text = read(bundlePath(b));
    assert.deepEqual(members(text).map((m) => m.file), b.members, `${b.name}: its members, in order`);
  }
  const core = members(read("js/bundles/core.js"));
  const app = core.find((m) => m.file === "js/app.js");
  assert.equal(app.code, await buildMember("js/app.js", read("js/app.js")), "app.js as the build makes it");
});

test("the same sources build the same bytes, and each version is the first 16 hex of the bundle's sha256", async () => {
  const one = await build(ROOT);
  const two = await build(ROOT);
  for (const [f, text] of one.files) assert.equal(two.files.get(f), text, `${f} is the same twice`);
  for (const b of CFG.bundles) {
    const text = one.files.get(bundlePath(b));
    assert.equal(one.versions[bundlePath(b)], hashOf(text));
    assert.match(one.versions[bundlePath(b)], /^[0-9a-f]{16}$/);
    const manifest = JSON.parse(one.files.get("qa/asset-manifest.json"));
    assert.deepEqual(manifest[bundlePath(b)], { v: hashOf(text), sha: hashOf(text) });
  }
});

test("stampPage writes each bundle's version where a page asks for it, and leaves every other address alone", () => {
  const v = { "js/bundles/core.js": "1111111111111111", "css/bundles/app.css": "2222222222222222" };
  const page = [
    '<link rel="stylesheet" href="css/bundles/app.css?v=old" />',
    '<link rel="preload" href="js/bundles/core.js" as="script" />',
    '<script src="js/bundles/core.js?v=0000000000000000"></script>',
    '<script src="js/app.js?v=20261130a"></script>',
    '<script src="js/bundles/other.js?v=9"></script>'
  ].join("\n");
  assert.equal(
    stampPage(page, v),
    [
      '<link rel="stylesheet" href="css/bundles/app.css?v=2222222222222222" />',
      '<link rel="preload" href="js/bundles/core.js?v=1111111111111111" as="script" />',
      '<script src="js/bundles/core.js?v=1111111111111111"></script>',
      '<script src="js/app.js?v=20261130a"></script>',
      '<script src="js/bundles/other.js?v=9"></script>'
    ].join("\n")
  );
});

test("the page loads each page bundle once, holds the lazy one only in its template, and loads no member by itself", () => {
  assert.deepEqual(placementProblems(read("index.html"), CFG), [], "control: index.html as it stands");
  const cfg = { bundles: [{ name: "core", load: "page", members: ["js/a.js"] }, { name: "practice", load: "lazy", members: ["js/p.js"] }] };
  const core = '<script src="js/bundles/core.js?v=1"></script>';
  const tpl = '<template id="vt-lazy-practice"><script src="js/bundles/practice.js?v=2"></script></template>';
  assert.deepEqual(placementProblems(core + tpl, cfg), []);
  assert.deepEqual(placementProblems(core + core + tpl, cfg), ["index.html loads js/bundles/core.js 2 times; a page bundle loads once"]);
  assert.deepEqual(placementProblems(`<!-- ${core} -->` + tpl, cfg), ["index.html loads js/bundles/core.js 0 times; a page bundle loads once"]);
  assert.deepEqual(placementProblems(core + '<script src="js/bundles/practice.js?v=2"></script>', cfg), [
    'index.html must hold js/bundles/practice.js once inside <template id="vt-lazy-practice"> and run it nowhere (found 0 held, 1 running)'
  ]);
  assert.deepEqual(placementProblems(core + tpl + '<script src="js/bundles/practice.js?v=2"></script>', cfg), [
    'index.html must hold js/bundles/practice.js once inside <template id="vt-lazy-practice"> and run it nowhere (found 1 held, 1 running)'
  ]);
  assert.deepEqual(placementProblems(core + `<!-- ${tpl} -->`, cfg), [
    'index.html must hold js/bundles/practice.js once inside <template id="vt-lazy-practice"> and run it nowhere (found 0 held, 0 running)'
  ]);
  assert.deepEqual(placementProblems(core + tpl + '<script src="js/a.js?v=1"></script>', cfg), ["index.html loads js/a.js by itself as well as in js/bundles/core.js: it would run twice"]);
});

test("the configuration is refused when a member would run twice, not at all, or is not a source file", () => {
  const exists = (f) => !f.includes("missing");
  assert.deepEqual(configProblems(CFG, () => true), [], "control: qa/bundles.json");
  const one = (b) => configProblems({ bundles: [b] }, exists);
  const ok = { name: "core", load: "page", members: ["js/a.js"] };
  assert.deepEqual(one(ok), []);
  assert.deepEqual(configProblems({ bundles: [] }), ["qa/bundles.json lists no bundles"]);
  assert.deepEqual(one({ ...ok, name: "Core" }), ['bundle name "Core" is not a plain lower-case name']);
  assert.deepEqual(configProblems({ bundles: [ok, { ...ok, members: ["js/b.js"] }] }, exists), ["bundle core is listed twice"]);
  assert.deepEqual(configProblems({ bundles: [ok, { name: "other", load: "lazy", members: ["js/a.js"] }] }, exists), ["js/a.js is in core and in other: it would run twice"]);
  assert.deepEqual(one({ ...ok, load: "eager" }), ['bundle core loads "eager"; expected page or lazy']);
  assert.deepEqual(one({ ...ok, kind: "wasm" }), ['bundle core is of kind "wasm"; expected one of js, css']);
  assert.deepEqual(one({ name: "app", kind: "css", load: "lazy", members: ["css/a.css"] }), ['bundle app loads "lazy"; expected page']);
  assert.deepEqual(one({ ...ok, members: [] }), ["bundle core has no members"]);
  assert.deepEqual(one({ ...ok, members: ["js/missing.js"] }), ["js/missing.js (in core) does not exist"]);
  assert.deepEqual(one({ ...ok, members: ["js/bundles/core.js"] }), ["js/bundles/core.js (in core) is not a .js file under js/ outside js/bundles/"]);
  assert.deepEqual(one({ ...ok, members: ["css/a.css"] }), ["css/a.css (in core) is not a .js file under js/ outside js/bundles/"]);
  assert.deepEqual(one({ ...ok, members: ["js/../secret.js"] }), ["js/../secret.js (in core) is not a .js file under js/ outside js/bundles/"]);
});

/** A tree of its own to build: one script member, one page, a manifest. */
function tree() {
  const root = mkdtempSync(path.join(tmpdir(), "vt-bundles-"));
  for (const d of ["qa", "js"]) mkdirSync(path.join(root, d), { recursive: true });
  writeFileSync(path.join(root, "qa/bundles.json"), JSON.stringify({ page: "index.html", bundles: [{ name: "core", load: "page", members: ["js/a.js"] }] }));
  writeFileSync(path.join(root, "qa/asset-manifest.json"), "{}\n");
  writeFileSync(path.join(root, "js/a.js"), "window.a = 'one';\n");
  writeFileSync(path.join(root, "index.html"), '<html><body><script src="js/bundles/core.js?v=0"></script></body></html>\n');
  return root;
}

function writeAll(root, files) {
  for (const [f, text] of files) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  }
}

test("a source edited without a rebuild is found: the bundle, its ?v= in the page and the manifest each differ", async () => {
  const root = tree();
  const first = await build(root);
  assert.deepEqual(drift(root, first.files).sort(), ["index.html", "js/bundles/core.js", "qa/asset-manifest.json"], "control: nothing built yet");
  writeAll(root, first.files);
  assert.deepEqual(drift(root, (await build(root)).files), [], "built and written: nothing differs");
  writeFileSync(path.join(root, "js/a.js"), "window.a = 'two';\n");
  const next = await build(root);
  assert.deepEqual(drift(root, next.files).sort(), ["index.html", "js/bundles/core.js", "qa/asset-manifest.json"]);
  assert.notEqual(next.versions["js/bundles/core.js"], first.versions["js/bundles/core.js"], "a new content is a new address");
  assert.match(next.files.get("index.html"), new RegExp(`core\\.js\\?v=${next.versions["js/bundles/core.js"]}`));
});

/** A page bundle and a lazy one, each member recording that it ran: built as qa/build-bundles.mjs builds them. */
const SKEW_CFG = {
  page: "index.html",
  bundles: [
    { name: "core", load: "page", members: ["js/a.js"] },
    { name: "practice", load: "lazy", members: ["js/b.js", "js/c.js"] },
    { name: "app", kind: "css", load: "page", members: ["css/x.css"] }
  ]
};
const ranSource = (f) => (f.endsWith(".css") ? "a{color:red}" : `window.ran.push(${JSON.stringify(f)});`);

async function skewBuild(cfg = SKEW_CFG, source = ranSource) {
  const bodies = [];
  for (const b of cfg.bundles) bodies.push(await bundleBody(b, source));
  const id = buildId(cfg, bodies);
  const text = async (name, as = id) => {
    const b = cfg.bundles.find((x) => x.name === name);
    return buildBundle(b, source, stampOf(b, cfg, as));
  };
  return { id, text };
}

/** Run the page's bundle, then the runtime, in one window: which members ran and the builds recorded. */
function runPage(core, practice) {
  const window = { ran: [] };
  const ctx = vm.createContext({ window, reportError: (e) => assert.fail(e.message) });
  // The bundles write window.VTBuild and read VTBuild: in a browser the window is the global, so they are one
  Object.defineProperty(ctx, "VTBuild", { get: () => window.VTBuild });
  vm.runInContext(core, ctx);
  vm.runInContext(practice, ctx);
  return JSON.parse(JSON.stringify({ ran: window.ran, build: window.VTBuild }));
}

test("every script bundle records one build; the runtime of another build than the page runs none of its members", async () => {
  const { id, text } = await skewBuild();
  assert.match(id, /^[0-9a-f]{16}$/);
  const same = runPage(await text("core"), await text("practice"));
  assert.deepEqual(same.ran, ["js/a.js", "js/b.js", "js/c.js"], "control: of one build, every member runs");
  assert.deepEqual(same.build, { core: id, practice: id });
  const skewed = runPage(await text("core", "0000000000000000"), await text("practice"));
  assert.deepEqual(skewed.ran, ["js/a.js"], "the runtime of the new build ran nothing on the old page");
  assert.deepEqual(skewed.build, { core: "0000000000000000", practice: id }, "and says which build it is, for the loader to tell");
  // Control: the same runtime unstamped runs on that page, so the stamp is what held it
  const bare = await buildBundle(SKEW_CFG.bundles[1], ranSource);
  assert.deepEqual(runPage(await text("core", "0000000000000000"), bare).ran, ["js/a.js", "js/b.js", "js/c.js"]);
  // The members read back without the block's close, and a stylesheet carries no stamp
  const practice = await text("practice");
  assert.deepEqual(members(practice).map((m) => m.file), ["js/b.js", "js/c.js"]);
  assert.ok(!members(practice)[1].code.includes(END), "the last member ends where the block's close begins");
  assert.ok(practice.endsWith(`${END}}\n`));
  assert.equal(await text("app"), await buildBundle(SKEW_CFG.bundles[2], ranSource), "the stylesheet is as built without a stamp");
});

test("the build id changes with any script member or the configuration, and with nothing else", async () => {
  const base = (await skewBuild()).id;
  assert.equal((await skewBuild()).id, base, "the same sources, the same id");
  const edited = await skewBuild(SKEW_CFG, (f) => (f === "js/b.js" ? "window.ran.push('b2');" : ranSource(f)));
  assert.notEqual(edited.id, base, "a runtime member changed: the page bundle's id changes with it");
  const moved = { ...SKEW_CFG, bundles: [SKEW_CFG.bundles[0], { ...SKEW_CFG.bundles[1], members: ["js/c.js", "js/b.js"] }, SKEW_CFG.bundles[2]] };
  assert.notEqual((await skewBuild(moved)).id, base, "the order changed");
  const styled = await skewBuild(SKEW_CFG, (f) => (f.endsWith(".css") ? "a{color:blue}" : ranSource(f)));
  assert.notEqual(styled.id, undefined);
  assert.equal(styled.id, base, "a stylesheet change leaves the scripts' build alone");
});

test("the shipped bundles are of one build: the page's and the runtime's stamps name the same id", () => {
  const stamp = (text, name) => text.match(new RegExp(`\\(window\\.VTBuild=window\\.VTBuild\\|\\|\\{\\}\\)\\[\"${name}\"\\]=\"([0-9a-f]{16})\";`))?.[1];
  const core = stamp(read("js/bundles/core.js"), "core");
  const practice = read("js/bundles/practice.js");
  assert.match(core || "", /^[0-9a-f]{16}$/, "the core bundle records its build");
  assert.equal(stamp(practice, "practice"), core);
  assert.ok(practice.includes(`if(VTBuild["core"]===${JSON.stringify(core)}){`), "the runtime runs only on a page of its build");
});

test("post-merge source drift restamps both bundles and all standalone consumers before release", async (t) => {
  const root = tree();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file, text) => writeFileSync(path.join(root, file), text);
  const get = (file) => readFileSync(path.join(root, file), "utf8");
  mkdirSync(path.join(root, "help"));
  put("qa/bundles.json", JSON.stringify({ page: "index.html", bundles: [
    { name: "core", load: "page", members: ["js/a.js"] },
    { name: "practice", load: "lazy", members: ["js/b.js"] }
  ] }));
  put("js/b.js", "window.b = 'practice';\n");
  put("index.html", '<script src="js/bundles/core.js?v=0"></script><template id="vt-lazy-practice"><script src="js/bundles/practice.js?v=0"></script></template>');
  put("guide.html", '<script src="js/a.js?v=seed"></script>');
  put("help/index.html", '<script src="../js/a.js?v=seed"></script>');
  writeAll(root, (await build(root)).files);
  assert.equal(assetMain(["--bump"], root), 0);
  assert.equal(assetMain([], root), 0, "positive control: all consumers coherent before the merge");
  // Simulate a source-only integration: both bundled and standalone copies are now stale.
  put("js/a.js", "window.a = 'merged-source';\n");
  const next = await build(root);
  assert.deepEqual(drift(root, next.files).sort(), ["index.html", "js/bundles/core.js", "js/bundles/practice.js", "qa/asset-manifest.json"]);
  assert.equal(assetMain([], root), 1, "stale standalone source must fail");
  writeAll(root, next.files);
  assert.equal(assetMain([], root), 1, "rebuilding bundles alone cannot repair the standalone consumers");
  assert.equal(assetMain(["--bump"], root), 0);
  assert.equal(assetMain([], root), 0);
  assert.deepEqual(drift(root, (await build(root)).files), [], "second build is byte-identical");
  const version = /js\/a\.js\?v=([^"]+)/.exec(get("guide.html"))[1];
  assert.notEqual(version, "seed");
  assert.ok(get("help/index.html").includes(`../js/a.js?v=${version}`));
});
