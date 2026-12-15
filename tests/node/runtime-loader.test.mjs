// js/runtime-loader.js: the exercise runtime (the "practice" bundle) fetched after the first load, or at once when an
// exercise is opened before it has come. Run against a stand-in document, so each request and answer is the test's.
// Wrong behaviours rejected:
//   - a second request while one is on its way (two copies of the runtime run, its modes defined twice);
//   - a failed request that is never asked again (one dropped request and no exercise opens until a reload);
//   - a runtime that "loaded" without defining VTPracticeModes taken as ready (Start answered by nothing);
//   - a fetch made in the first load's way: prefetch() fetching at once instead of when the browser is idle, or at all
//     for a visitor who asked to save data;
//   - a page that has already run the runtime's files (a test page, qa/index.html) fetching it again;
//   - a runtime of another build than the page (a deploy since the tab was opened) taken for a failed line: asked
//     for again and again, or reported as a connection problem, where only a reload helps.
//   - a prefetch that was waiting for an idle moment when an open asked first fetching anyway, after that open
//     failed: a request on the failing line that the next open joins and fails with, instead of asking again.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../../js/runtime-loader.js", import.meta.url), "utf8");
const SRC = "js/bundles/practice.js?v=0123456789abcdef";
const REPORTS_SRC = "js/bundles/reports.js?v=fedcba9876543210";
/** The page's templates (index.html): each lazy bundle's address. */
const TEMPLATES = { "vt-lazy-practice": SRC, "vt-lazy-reports": REPORTS_SRC };

/** A window with the loader run in it: what it appends, and the idle callbacks and timers it asks for. */
function load({ template = true, saveData = false, idle = true, practiceModes = false } = {}) {
  const appended = [];
  const idles = [];
  const timers = [];
  const head = {
    appendChild(el) {
      el.parentNode = head;
      appended.push(el);
    },
    removeChild(el) {
      el.parentNode = null;
    }
  };
  const document = {
    head,
    documentElement: head,
    getElementById: (id) => (template && TEMPLATES[id] ? { content: { querySelector: (sel) => (sel === "script[src]" ? { getAttribute: () => TEMPLATES[id] } : null) } } : null),
    createElement: (tag) => ({ tag, parentNode: null })
  };
  const window = { document, navigator: { connection: { saveData } }, setTimeout: (f, ms) => timers.push({ f, ms }) };
  if (idle) window.requestIdleCallback = (f, opts) => idles.push({ f, opts });
  if (practiceModes) window.VTPracticeModes = {};
  vm.runInContext(SOURCE, vm.createContext({ window, setTimeout: window.setTimeout, Promise, Error }));
  return { window, R: window.VTRuntime, B: window.VTReportsBundle, appended, idles, timers };
}

const settle = () => new Promise((r) => setImmediate(r));

test("one request at the template's address, shared by every open asked for meanwhile; ready once the runtime has run", async () => {
  const { window, R, appended } = load();
  assert.equal(R.ready(), false);
  const a = R.load();
  const b = R.load();
  assert.equal(a, b, "the second open waits for the same request");
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, SRC);
  window.VTPracticeModes = {};
  appended[0].onload();
  await a;
  assert.equal(R.ready(), true);
  await R.load();
  assert.equal(appended.length, 1, "nothing is fetched once it has run");
});

test("a failed request is reported, its element removed, and the next open asks again", async () => {
  const { window, R, appended } = load();
  const first = R.load();
  appended[0].onerror();
  await assert.rejects(first, new RegExp(`did not load: ${SRC.replace(/[?.]/g, "\\$&")}`));
  assert.equal(appended[0].parentNode, null, "the failed element is taken out");
  const again = R.load();
  assert.equal(appended.length, 2, "asked again");
  window.VTPracticeModes = {};
  appended[1].onload();
  await again;
  assert.equal(R.ready(), true);
});

test("a runtime that ran without defining VTPracticeModes is not taken for one", async () => {
  const { R, appended } = load();
  const p = R.load();
  appended[0].onload();
  await assert.rejects(p, /ran without defining VTPracticeModes/);
  assert.equal(R.ready(), false);
});

test("a page that names no runtime says so, and a page that ran its files fetches nothing", async () => {
  const none = load({ template: false });
  await assert.rejects(none.R.load(), /names no exercise runtime \(#vt-lazy-practice\)/);
  assert.equal(none.appended.length, 0);
  const ran = load({ practiceModes: true });
  assert.equal(ran.R.ready(), true);
  await ran.R.load();
  ran.R.prefetch();
  assert.deepEqual([ran.appended.length, ran.idles.length], [0, 0]);
});

test("prefetch waits for the browser to be idle (at most a second), and never runs for a visitor saving data", async () => {
  const { R, appended, idles } = load();
  R.prefetch();
  assert.equal(appended.length, 0, "nothing is fetched in the first load's way");
  assert.equal(idles.length, 1);
  assert.equal(idles[0].opts.timeout, 1000);
  idles[0].f();
  assert.equal(appended.length, 1, "fetched once idle");
  R.prefetch();
  assert.equal(idles.length, 1, "not asked twice while on its way");
  // A failed prefetch is quiet: the open that needs it asks again, and says so if it fails
  appended[0].onerror();
  await settle();

  const saving = load({ saveData: true });
  saving.R.prefetch();
  assert.deepEqual([saving.appended.length, saving.idles.length, saving.timers.length], [0, 0, 0]);
  const p = saving.R.load();
  assert.equal(saving.appended.length, 1, "an open still fetches it");
  saving.appended[0].onerror();
  await assert.rejects(p);
});

test("a prefetch still waiting when an open has asked first fetches nothing, so the next open's request is its own", async () => {
  const { window, R, appended, idles } = load();
  R.prefetch();
  assert.equal(idles.length, 1, "control: the prefetch waits for an idle moment");
  const first = R.load();
  appended[0].onerror();
  await assert.rejects(first);
  idles[0].f();
  await settle();
  assert.equal(appended.length, 1, "the late prefetch asked for nothing");
  const again = R.load();
  assert.equal(appended.length, 2, "the next open asks on its own");
  window.VTPracticeModes = {};
  appended[1].onload();
  await again;
  assert.equal(R.ready(), true);
});

test("control: a prefetch that no open came before fetches when its idle moment comes", async () => {
  const { R, appended, idles } = load();
  R.prefetch();
  assert.equal(appended.length, 0);
  idles[0].f();
  assert.equal(appended.length, 1, "fetched once idle");
});

test("without requestIdleCallback (Safari) prefetch waits 200 ms", () => {
  const { R, appended, timers } = load({ idle: false });
  R.prefetch();
  assert.equal(appended.length, 0);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 200);
  timers[0].f();
  assert.equal(appended.length, 1);
});

test("a runtime of another build than the page is told apart from a failed line, and never asked for again", async () => {
  const { window, R, appended, idles } = load();
  window.VTBuild = { core: "1111111111111111" };
  const first = R.load();
  // What qa/build-bundles.mjs's stamp does on a page of another build: it records its own and runs nothing
  window.VTBuild.practice = "2222222222222222";
  appended[0].onload();
  const err = await first.then(() => null, (e) => e);
  assert.equal(err?.code, "skew");
  assert.match(err.message, /of build 2222222222222222, the page of build 1111111111111111: reload the page/);
  assert.equal(R.ready(), false);
  const again = await R.load().then(() => null, (e) => e);
  assert.equal(again, err, "the next open is told the same at once");
  R.prefetch();
  assert.deepEqual([appended.length, idles.length], [1, 0], "nothing asked for again: the server would send the same");

  // Control: the same quiet runtime without a build record is a failed one, asked for again
  const plain = load();
  const p = plain.R.load();
  plain.appended[0].onload();
  const e2 = await p.then(() => null, (e) => e);
  assert.equal(e2?.code, undefined);
  assert.match(e2.message, /ran without defining VTPracticeModes/);
  plain.R.load();
  assert.equal(plain.appended.length, 2);
  // Control: of one build, the runtime that ran is ready
  const one = load();
  one.window.VTBuild = { core: "1111111111111111" };
  const q = one.R.load();
  one.window.VTBuild.practice = "1111111111111111";
  one.window.VTPracticeModes = {};
  one.appended[0].onload();
  await q;
  assert.equal(one.R.ready(), true);
});

// The report dialog (the "reports" bundle, js/report-entry.js) is a second lazy bundle with a loader of its own.
test("the report dialog's loader is its own: its template's address, ready once VTReports is defined, its build read from its own stamp", async () => {
  const { window, R, B, appended } = load();
  const p = B.load();
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, REPORTS_SRC, "the reports template's address, not the runtime's");
  window.VTReports = {};
  appended[0].onload();
  await p;
  assert.equal(B.ready(), true);
  assert.equal(R.ready(), false, "the runtime is not taken for come");

  // A dialog of another build: its own stamp says so
  const skewed = load();
  skewed.window.VTBuild = { core: "1111111111111111", practice: "1111111111111111" };
  const q = skewed.B.load();
  skewed.window.VTBuild.reports = "2222222222222222";
  skewed.appended[0].onload();
  const err = await q.then(() => null, (e) => e);
  assert.equal(err?.code, "skew");
  assert.match(err.message, /report dialog is of build 2222222222222222, the page of build 1111111111111111/);

  // Control: a runtime of another build does not make a quiet dialog of the page's build a skewed one
  const other = load();
  other.window.VTBuild = { core: "1111111111111111", practice: "2222222222222222" };
  const r = other.B.load();
  other.window.VTBuild.reports = "1111111111111111";
  other.appended[0].onload();
  const e2 = await r.then(() => null, (e) => e);
  assert.equal(e2?.code, undefined);
  assert.match(e2.message, /report dialog ran without defining VTReports/);
});

test("settled() waits for the request on its way, a failed one too, and settles at once when none is", async () => {
  const { window, R, appended } = load();
  let done = false;
  await R.settled();
  const p = R.load();
  R.settled().then(() => (done = true));
  await settle();
  assert.equal(done, false, "not while the runtime is on its way");
  window.VTPracticeModes = {};
  appended[0].onload();
  await p;
  await settle();
  assert.equal(done, true, "settled once it has come");

  const failing = load();
  let after = false;
  const f = failing.R.load();
  failing.R.settled().then(() => (after = true));
  failing.appended[0].onerror();
  await assert.rejects(f);
  await settle();
  assert.equal(after, true, "a failed request settles it too, without throwing");
});
