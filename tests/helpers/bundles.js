/**
 * Holding, breaking or removing one of the app's scripts, now that index.html
 * runs them in bundles.
 *
 * index.html no longer asks for js/app.js or js/i18n.js: it runs
 * js/bundles/core.js, the members of qa/bundles.json joined in order, each
 * marked with a comment that names its file and wrapped in its own try/catch
 * (qa/build-bundles.mjs). A route on "** /js/app.js*" never fires there, and a
 * test that held, broke or removed a script that way passes with nothing held,
 * broken or removed (tests/node/bundle-routes.test.mjs finds such a route).
 * routeMembers routes the bundle instead, and changes the members it is asked
 * to in the copy the browser receives:
 *
 *   "drop"             the member is left out: a script that never ran (a 404, a blocked request)
 *   { code }           the member runs this source instead, in its own try/catch as built
 *   { hold }           the member, and every member after it, wait for the promise (or for
 *                      the one the function returns when the member is asked for)
 *
 * A hold serves the bundle in parts. Each part ends by asking for the next with
 * document.write, which is how a parser-blocking script puts another
 * parser-blocking script right after itself: the next part runs where the next
 * tag of the page would have, before the parser goes on, as a held script did.
 * So only a bundle the page loads ("page" in qa/bundles.json) can be held; the
 * exercise runtime ("lazy") is fetched after the page has been read, where
 * document.write would replace the page: hold the whole of it with page.route.
 *
 * It fails loudly rather than pass with nothing changed: a file in no bundle
 * throws here, and a served bundle that lacks a member asked for is answered
 * with a 500, so the page never starts.
 *
 * Each part also records the members it ran in window.__vtMembersRun, which
 * membersRun / waitForMember read.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "qa/bundles.json"), "utf8"));
const OUT = { js: { out: "js/bundles", ext: ".js" }, css: { out: "css/bundles", ext: ".css" } };
const MARK = /\/\*! vt:member (\S+) \*\//g;
// Where a lazy bundle's members end and the block that runs them only on a page of its build closes (qa/build-bundles.mjs END)
const END = "/*! vt:end */";
// What a member that throws as it loads does in a built bundle (qa/build-bundles.mjs REPORT)
const REPORT = "window.reportError?reportError(e):setTimeout(function(){throw e})";

/** The address a page loads a bundle at, without its ?v=. */
function bundlePath(bundle) {
  const k = OUT[bundle.kind || "js"];
  return `${k.out}/${bundle.name}${k.ext}`;
}

/** The bundle that holds a file, or null. */
function bundleOf(file) {
  return CONFIG.bundles.find((b) => b.members.includes(file)) || null;
}

/**
 * A built bundle's text read as its head (the comment and the build's stamp), its members in order, and its end (a
 * lazy bundle's close of the block that holds them): { head, members: [{ file, code }], end }.
 */
function splitBundle(text) {
  const marks = [...text.matchAll(MARK)];
  const at = text.indexOf(END);
  const stop = at === -1 ? text.length : at;
  const head = marks.length ? text.slice(0, marks[0].index) : text.slice(0, stop);
  const members = marks.map((m, i) => ({ file: m[1], code: text.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : stop) }));
  return { head, members, end: text.slice(stop) };
}

/** A member as the build writes one, with this source in it. */
function memberText(file, code, kind = "js") {
  if (kind === "css") return `/*! vt:member ${file} */\n${code}\n`;
  return `/*! vt:member ${file} */try{${code}\n}catch(e){${REPORT}}\n`;
}

const holdable = (h) => typeof h === "function" || (!!h && typeof h.then === "function");

function checkPlan(plan) {
  const byBundle = new Map();
  for (const [file, how] of Object.entries(plan)) {
    const b = bundleOf(file);
    if (!b) throw new Error(`${file} is in no bundle of qa/bundles.json: route it by its own address`);
    const kind = how === "drop" ? "drop" : how && typeof how.code === "string" ? "code" : how && holdable(how.hold) ? "hold" : null;
    if (!kind) throw new Error(`${file}: expected "drop", { code: "..." } or { hold: promise | () => promise }`);
    if (kind === "hold" && (b.load !== "page" || (b.kind || "js") !== "js")) throw new Error(`${file} is in ${b.name}, which is no script the page runs as it is read: hold the whole bundle with page.route`);
    if (!byBundle.has(b)) byBundle.set(b, {});
    byBundle.get(b)[file] = how;
  }
  return byBundle;
}

/**
 * The parts a bundle is served in under a plan: [{ files, text, hold }], where
 * the first starts at the bundle's head and each later one at a held member.
 * `next(i)` is the address of part i.
 */
function partsOf(text, plan, next, kind = "js") {
  const { head, members, end } = splitBundle(text);
  const missing = Object.keys(plan).filter((f) => !members.some((m) => m.file === f));
  if (missing.length) throw new Error(`the served bundle holds no ${missing.join(", ")}`);
  const parts = [{ files: [], body: [head], hold: null }];
  for (const m of members) {
    const how = plan[m.file];
    if (how && holdable(how.hold)) parts.push({ files: [], body: [], hold: how.hold });
    const part = parts[parts.length - 1];
    if (how === "drop") continue;
    part.files.push(m.file);
    part.body.push(how && typeof how.code === "string" ? memberText(m.file, how.code, kind) : m.code);
  }
  return parts.map((p, i) => {
    const tail = kind === "css" ? "" : `;(window.__vtMembersRun=window.__vtMembersRun||[]).push(${p.files.map((f) => JSON.stringify(f)).join(",")});\n`;
    const last = i + 1 === parts.length;
    const ask = last ? "" : `document.write(${JSON.stringify(`<script src="${next(i + 1)}"></script>`)});\n`;
    return { files: p.files, hold: p.hold, text: p.body.join("") + tail + (last ? end : "") + ask };
  });
}

/**
 * Route the bundles that hold the files of `plan` ({ "js/app.js": "drop" | { code } | { hold } }).
 * Resolves to { served }, the parts the browser has been sent, as [{ bundle, part, files }].
 */
async function routeMembers(page, plan) {
  const served = [];
  for (const [b, edits] of checkPlan(plan)) {
    const kind = b.kind || "js";
    await page.route(`**/${bundlePath(b)}*`, async (route) => {
      const url = new URL(route.request().url());
      const index = Number(url.searchParams.get("vt-part") || 0);
      url.searchParams.delete("vt-part");
      const res = await route.fetch({ url: url.href });
      let parts;
      try {
        const at = (i) => `${url.href}${url.search ? "&" : "?"}vt-part=${i}`;
        parts = partsOf(await res.text(), edits, at, kind);
      } catch (e) {
        await route.fulfill({ status: 500, contentType: "text/plain", body: `tests/helpers/bundles.js: ${e.message}` });
        throw e;
      }
      const part = parts[index];
      // A function is called when the part is asked for, so a delay counts from the request, as a slow answer does
      if (part.hold) await (typeof part.hold === "function" ? part.hold() : part.hold);
      served.push({ bundle: b.name, part: index, files: part.files });
      await route.fulfill({ status: 200, contentType: kind === "css" ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", body: part.text });
    });
  }
  return { served };
}

/** The members the page has run so far, in a page routed with routeMembers. */
function membersRun(page) {
  return page.evaluate(() => (window.__vtMembersRun || []).slice());
}

/** Wait until the part that holds `file` has run (a page routed with routeMembers). */
function waitForMember(page, file, options) {
  return page.waitForFunction((f) => (window.__vtMembersRun || []).includes(f), file, options);
}

/**
 * Wait until the exercise runtime (js/bundles/practice.js) has run, for a test that reads its globals
 * (VTPracticeModes, VTViz, ...) before an exercise is opened. It is fetched once the app is ready
 * (js/runtime-loader.js); this asks for it at once, so a page whose clock the test holds (page.clock),
 * where the idle callback that fetches it never comes, does not wait forever.
 */
function runtimeReady(page) {
  return page.evaluate(() => window.VTRuntime.load());
}

/** A delay counted from the request, for { hold: after(1500) }: a slow answer. */
function after(ms) {
  return () => new Promise((r) => setTimeout(r, ms));
}

/** A promise that never resolves, for a script that never arrives. */
const NEVER = new Promise(() => {});

module.exports = { CONFIG, END, REPORT, NEVER, after, bundleOf, bundlePath, memberText, membersRun, partsOf, routeMembers, runtimeReady, splitBundle, waitForMember };
