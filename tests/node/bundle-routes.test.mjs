// No browser test routes, awaits or selects one of the app's scripts by its own address on index.html.
//
// index.html runs its scripts inside bundles (qa/bundles.json, qa/build-bundles.mjs): it never asks for js/app.js
// or js/i18n.js, so page.route("**/js/i18n.js*", abort) never fires there, and a test that meant "the app without
// its strings" passes with the strings there. tests/helpers/bundles.js routes the bundle and changes the member
// instead. Wrong behaviours rejected here:
//   - a route, unroute, waitForRequest or waitForResponse whose pattern matches a member's own address and not the
//     bundle's (a glob or a regex);
//   - a selector for a script element by a member's address (script[src*="js/i18n-early.js"]), which no page has;
//   - an exception below that nothing needs any more.
// What it cannot see: a pattern built at run time (a variable, a template with ${...}); those are read as matching
// anything, which a bundle's address matches too.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const ROOT = new URL("../../", import.meta.url);
const CONFIG = JSON.parse(readFileSync(new URL("qa/bundles.json", ROOT), "utf8"));
const OUT = { js: "js/bundles/", css: "css/bundles/" };
const EXT = { js: ".js", css: ".css" };
const ORIGIN = "http://127.0.0.1:8765/";

/** Each member's address and its bundle's, as a page asks for them. */
export const MEMBERS = CONFIG.bundles.flatMap((b) =>
  b.members.map((file) => ({ file, url: `${ORIGIN}${file}?v=0123456789abcdef`, bundle: `${ORIGIN}${OUT[b.kind || "js"]}${b.name}${EXT[b.kind || "js"]}?v=0123456789abcdef` }))
);

// A route that is right because the page it serves loads the file on its own: spec → pattern → why
const EXCEPTIONS = {
  "tests/reports.spec.js": { '"**/js/account.js*"': "guide.html loads js/account.js on its own, and the test opens guide.html" }
};

/** A Playwright glob as a regular expression: ** any characters, * any but a slash, {a,b} either. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      re += ".*";
      i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "{") re += "(?:";
    else if (c === "}") re += ")";
    else if (c === ",") re += "|";
    else re += /[.+?^$()|[\]\\]/.test(c) ? `\\${c}` : c;
  }
  return new RegExp(`^${re}$`);
}

/** The test a pattern literal stands for: a string glob, a template (its ${...} read as anything), or a regex. */
export function matcherOf(literal) {
  const regex = literal.match(/^\/(.+)\/([a-z]*)$/s);
  if (regex) return (url) => new RegExp(regex[1], regex[2].replace("g", "")).test(url);
  const body = literal.slice(1, -1).replace(/\$\{[^}]*\}/g, "**");
  return (url) => globToRegExp(body).test(url);
}

const CALL = /\.(?:route|unroute|waitForRequest|waitForResponse)\(\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|\/(?:[^/\\\n]|\\.)+\/[a-z]*)/g;
const SELECTOR = /script\[src[*^$]?=\s*\\?["']?([\w./-]+)/g;

/** What a test file asks of a member's own address: [{ line, pattern, member }]. */
export function memberRoutes(text) {
  const found = [];
  const lineOf = (i) => text.slice(0, i).split("\n").length;
  for (const m of text.matchAll(CALL)) {
    const test = matcherOf(m[1]);
    const hit = MEMBERS.find((x) => test(x.url) && !test(x.bundle));
    if (hit) found.push({ line: lineOf(m.index), pattern: m[1], member: hit.file });
  }
  for (const m of text.matchAll(SELECTOR)) {
    const hit = MEMBERS.find((x) => m[1].endsWith(x.file));
    if (hit) found.push({ line: lineOf(m.index), pattern: m[0], member: hit.file });
  }
  return found;
}

function testFiles(dir = "tests") {
  return readdirSync(new URL(dir, ROOT), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "node" ? [] : testFiles(`${dir}/${e.name}`)) : /\.(?:c?js|mjs)$/.test(e.name) ? [`${dir}/${e.name}`] : []
  );
}

test("no browser test asks for one of the app's scripts by an address index.html never asks for", () => {
  const files = testFiles();
  assert.ok(files.length > 100 && files.includes("tests/redteam-boot-a11y-privacy.spec.js"), `control: the specs are read (${files.length})`);
  const found = [];
  const used = new Set();
  for (const f of files) {
    for (const r of memberRoutes(readFileSync(new URL(f, ROOT), "utf8"))) {
      if (EXCEPTIONS[f]?.[r.pattern]) used.add(`${f} ${r.pattern}`);
      else found.push(`${f}:${r.line} ${r.pattern} names ${r.member}, which runs inside a bundle: use tests/helpers/bundles.js`);
    }
  }
  assert.deepEqual(found, []);
  const stale = Object.entries(EXCEPTIONS).flatMap(([f, rows]) => Object.keys(rows).map((p) => `${f} ${p}`)).filter((k) => !used.has(k));
  assert.deepEqual(stale, [], "an exception nothing needs any more");
});

test("control: the check sees a glob, a regex and a selector by a member's address, and lets the bundle's and broad ones pass", () => {
  const seen = (src) => memberRoutes(src).map((r) => r.member);
  assert.deepEqual(seen(`await page.route("**/js/i18n.js*", (r) => r.abort());`), ["js/i18n.js"]);
  assert.deepEqual(seen(`await page.route(/\\/js\\/(billing-config|billing|license)\\.js(\\?.*)?$/, h);`), ["js/license.js"]);
  assert.deepEqual(seen("await page.unroute(`**/js/app.js*`);"), ["js/app.js"]);
  assert.deepEqual(seen(`page.waitForRequest("**/js/scenes/pitch.js*")`), ["js/scenes/pitch.js"]);
  assert.deepEqual(seen(`document.querySelector('script[src*="js/i18n-early.js"]')`), ["js/i18n-early.js"]);
  assert.deepEqual(seen(`await page.route("**/css/styles.css*", h);`), ["css/styles.css"]);
  // Not a member's own address: the bundle's, every script, a file of its own, the worker's, one built at run time
  assert.deepEqual(seen(`await page.route("**/js/bundles/core.js*", h);`), []);
  assert.deepEqual(seen(`await page.route("**/js/**", h);`), []);
  assert.deepEqual(seen(`await page.route("**/js/billing-config.js*", h);`), []);
  assert.deepEqual(seen(`await page.route(/\\/js\\/billing-config\\.js(\\?.*)?$/, h);`), []);
  assert.deepEqual(seen("await page.route(`${API}/**`, h); await page.route(glob, h);"), []);
});

test("control: the glob reading is Playwright's", () => {
  assert.ok(globToRegExp("**/js/app.js*").test(`${ORIGIN}js/app.js?v=1`));
  assert.ok(!globToRegExp("**/js/app.js*").test(`${ORIGIN}js/bundles/core.js?v=1`));
  assert.ok(!globToRegExp("*/js/app.js").test(`${ORIGIN}js/app.js`), "one * does not cross a slash");
  assert.ok(globToRegExp("**/js/{app,i18n}.js*").test(`${ORIGIN}js/i18n.js?v=1`));
  assert.ok(!globToRegExp("**/js/app?js").test(`${ORIGIN}js/app.js`), "? is a question mark");
});
