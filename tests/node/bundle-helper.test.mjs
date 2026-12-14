// tests/helpers/bundles.js: how a browser test holds, replaces or drops one member of a bundle. The helper is what
// keeps those tests from passing with nothing held, so it is judged here on a bundle the build makes. Wrong behaviours
// rejected:
//   - a hold that serves the whole bundle at once (the held member runs at once: the test holds nothing);
//   - a part that does not ask for the next, or asks for it at another address (the page stops halfway);
//   - a member asked for that the bundle lacks served as if it were there (the test passes with nothing changed);
//   - a replacement run outside the try/catch every built member has (its throw stops the members after it);
//   - a hold on a bundle the parser does not run (document.write after the page is read replaces the page);
//   - a routed runtime that loses the close of its build's block (it no longer parses: the test runs no runtime).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { REPORT, buildBundle, buildMember, stampOf } from "../../qa/build-bundles.mjs";

const require = createRequire(import.meta.url);
const H = require("../helpers/bundles.js");

const FILES = ["js/focus-trap.js", "js/i18n.js", "js/i18n-early.js", "js/app.js", "js/boot-ready.js"];
const bundle = () => buildBundle({ name: "core", members: FILES }, (f) => `window.ran.push(${JSON.stringify(f)});`);
const next = (i) => `js/bundles/core.js?v=1&vt-part=${i}`;

/** Run the parts a page would: each part's document.write asks for the next by its address. */
function runParts(parts) {
  const window = { ran: [] };
  const asked = [];
  const document = { write: (html) => asked.push(html.match(/src="([^"]+)"/)[1]) };
  const ctx = vm.createContext({ window, document, reportError: (e) => (window.reported = e.message) });
  window.reportError = ctx.reportError;
  for (const p of parts) vm.runInContext(p.text, ctx);
  // Copied out of the context's realm, so deepEqual compares values and not prototypes
  return JSON.parse(JSON.stringify({ ran: window.ran, run: window.__vtMembersRun, asked, reported: window.reported }));
}

test("with no hold the bundle is one part: a dropped member never runs, a replaced one runs its own code, in its place", async () => {
  const parts = H.partsOf(await bundle(), { "js/i18n.js": "drop", "js/app.js": { code: "window.ran.push('stand-in');" } }, next);
  assert.equal(parts.length, 1);
  const r = runParts(parts);
  assert.deepEqual(r.ran, ["js/focus-trap.js", "js/i18n-early.js", "stand-in", "js/boot-ready.js"]);
  assert.deepEqual(r.run, ["js/focus-trap.js", "js/i18n-early.js", "js/app.js", "js/boot-ready.js"]);
  assert.deepEqual(r.asked, []);
});

test("each hold starts a part that the part before asks for, and carries its hold", async () => {
  const gate = Promise.resolve();
  const parts = H.partsOf(await bundle(), { "js/i18n.js": { hold: gate }, "js/app.js": { hold: H.after(5) } }, next);
  assert.deepEqual(parts.map((p) => p.files), [["js/focus-trap.js"], ["js/i18n.js", "js/i18n-early.js"], ["js/app.js", "js/boot-ready.js"]]);
  assert.equal(parts[0].hold, null);
  assert.equal(parts[1].hold, gate);
  assert.equal(typeof parts[2].hold, "function", "a delay counts from the request");
  const r = runParts(parts);
  assert.deepEqual(r.asked, [next(1), next(2)]);
  assert.deepEqual(r.ran, FILES, "all of them, in order, once every part has come");
  // Part by part: before the second part comes, only the first has run
  const first = runParts(parts.slice(0, 1));
  assert.deepEqual([first.ran, first.run], [["js/focus-trap.js"], ["js/focus-trap.js"]]);
});

test("a replacement runs in a try/catch as a built member does, and the helper's wrapper is the build's", async () => {
  const parts = H.partsOf(await bundle(), { "js/i18n.js": { code: "throw new Error('i18n broke');" } }, next);
  const r = runParts(parts);
  assert.equal(r.reported, "i18n broke");
  assert.deepEqual(r.ran, ["js/focus-trap.js", "js/i18n-early.js", "js/app.js", "js/boot-ready.js"], "the members after it still run");
  assert.equal(H.REPORT, REPORT);
  // esbuild ends its output with a newline; given that output, the helper writes the member the build does
  assert.equal(H.memberText("js/x.js", "window.x=1;\n"), await buildMember("js/x.js", "window.x=1;"));
});

test("a member the served bundle lacks fails the route with a 500, and a plan the helper cannot carry out throws", async () => {
  assert.throws(() => H.partsOf("/*! head */\n", { "js/app.js": "drop" }, next), /holds no js\/app\.js/);
  const page = { routes: [], route: async (glob, handler) => page.routes.push({ glob, handler }) };
  await assert.rejects(H.routeMembers(page, { "js/nope.js": "drop" }), /in no bundle/);
  await assert.rejects(H.routeMembers(page, { "js/app.js": "skip" }), /expected "drop"/);
  await assert.rejects(H.routeMembers(page, { "js/practice-modes.js": { hold: H.NEVER } }), /hold the whole bundle/);
  await assert.rejects(H.routeMembers(page, { "css/styles.css": { hold: H.NEVER } }), /hold the whole bundle/);
  assert.equal(page.routes.length, 0, "nothing routed for a plan that cannot be carried out");

  await H.routeMembers(page, { "js/app.js": "drop" });
  assert.deepEqual(page.routes.map((r) => r.glob), ["**/js/bundles/core.js*"]);
  const fulfilled = [];
  const route = (url, text) => ({ request: () => ({ url: () => url }), fetch: async () => ({ text: async () => text }), fulfill: async (r) => fulfilled.push(r) });
  await assert.rejects(page.routes[0].handler(route("http://h/js/bundles/core.js?v=1", "/*! not a bundle */")), /holds no js\/app\.js/);
  assert.equal(fulfilled[0].status, 500);
});

test("the route serves each part at its own address, a held one only once its hold has resolved", async () => {
  const text = await bundle();
  const page = { routes: [], route: async (glob, handler) => page.routes.push({ glob, handler }) };
  let open;
  const { served } = await H.routeMembers(page, { "js/app.js": { hold: new Promise((r) => (open = r)) } });
  const fulfilled = [];
  const fetched = [];
  const route = (url) => ({
    request: () => ({ url: () => url }),
    fetch: async ({ url: u }) => (fetched.push(u), { text: async () => text }),
    fulfill: async (r) => fulfilled.push(r)
  });
  await page.routes[0].handler(route("http://h/js/bundles/core.js?v=abc"));
  assert.match(fulfilled[0].body, /document\.write\("<script src=\\"http:\/\/h\/js\/bundles\/core\.js\?v=abc&vt-part=1\\"><\/script>"\)/);
  let done = false;
  const second = page.routes[0].handler(route("http://h/js/bundles/core.js?v=abc&vt-part=1")).then(() => (done = true));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(done, false, "held");
  open();
  await second;
  assert.deepEqual(fetched, ["http://h/js/bundles/core.js?v=abc", "http://h/js/bundles/core.js?v=abc"], "each part cut from the bundle at its real address");
  assert.deepEqual(served.map((s) => [s.part, s.files[0]]), [[0, "js/focus-trap.js"], [1, "js/app.js"]]);
  assert.match(fulfilled[1].body, /vt:member js\/app\.js/);
  assert.doesNotMatch(fulfilled[1].body, /document\.write/, "the last part asks for nothing");
});

test("a runtime routed with a member dropped or replaced keeps its build's block whole, and still runs only on its build", async () => {
  const cfg = { bundles: [{ name: "core", load: "page", members: ["js/a.js"] }, { name: "practice", load: "lazy", members: ["js/b.js", "js/c.js"] }] };
  const practice = await buildBundle(cfg.bundles[1], (f) => `window.ran.push(${JSON.stringify(f)});`, stampOf(cfg.bundles[1], cfg, "1111111111111111"));
  assert.ok(practice.endsWith(`${H.END}}\n`), "control: the runtime ends with its block's close");
  const run = (parts, core) => {
    const window = { ran: [], VTBuild: { core } };
    const ctx = vm.createContext({ window, document: {}, reportError: (e) => assert.fail(e.message) });
    Object.defineProperty(ctx, "VTBuild", { get: () => window.VTBuild });
    for (const p of parts) vm.runInContext(p.text, ctx);
    return JSON.parse(JSON.stringify({ ran: window.ran, run: window.__vtMembersRun || [] }));
  };
  const dropped = H.partsOf(practice, { "js/c.js": "drop" }, next);
  assert.equal(dropped.length, 1);
  assert.deepEqual(run(dropped, "1111111111111111"), { ran: ["js/b.js"], run: ["js/b.js"] }, "the last member dropped, the block still closes");
  const replaced = H.partsOf(practice, { "js/c.js": { code: "window.ran.push('stand-in');" } }, next);
  assert.deepEqual(run(replaced, "1111111111111111").ran, ["js/b.js", "stand-in"]);
  assert.deepEqual(run(replaced, "2222222222222222"), { ran: [], run: [] }, "on a page of another build, nothing of it runs, the record included");
});
