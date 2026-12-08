// index.html runs four scripts as it is read: js/boot-head.js and js/site-version.js in <head>, then
// js/billing-config.js and the core bundle (qa/bundles.json, built by qa/build-bundles.mjs) at the end of <body>.
// Chromium's preload scanner stops at the page's CSP <meta>, so a script the parser meets after the first one that
// stops it (boot-head.js) is not even requested until that one has arrived and run: one round trip later, 0.6 s on
// slow 4G (measured 2026-12-01: the stylesheets started at 1.23 s instead of 0.61 s). Before the bundles the same
// stop made 53 body scripts wait for each other, and the app started after 11 s on a 4G phone (review of PR #42).
//
// So every script the page runs is preloaded, and so is asked for before the parser stops: the preloads and the
// stylesheet stand after the CSP <meta> (a request made above it is made outside the policy) and before the first
// script. The first is preloaded too, and first: a server that follows the browser's priorities sends requests of the
// same priority one after another in the order they were made (Chromium's HTTP/2 and HTTP/3 priorities: scripts are
// not sent in parallel), and boot-head.js asked for after the core bundle would wait for the whole bundle before the
// parser could read on. A preload is used only by a <script> at exactly its address (?v= included) and in the same
// CORS mode; any other is a second download of the same file and leaves the first unused. So the two lists must be
// the same, in the same order, and nothing preloaded may go unused.
//
// The 53 preloads stood after the hero's markup, because from <head> they held the first paint back by 0.1 s. There are
// three now, asked for before the parser stops at boot-head.js instead of after it: one round trip earlier, and the
// first paint came at 1.71 s against 2.42 s before the bundles (qa/perf-budget.mjs, slow 4G, median of 5).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");

/**
 * The markup as the parser reads it: no comments, and nothing inside
 * <noscript> or <template>, which never runs while scripts do. Matched on the
 * raw text, a script tag commented out, or a preload, passed for a live one
 * (review of PR #42, rt4).
 */
export function live(page) {
  return page.replace(/<!--[\s\S]*?-->/g, "").replace(/<(noscript|template)\b[\s\S]*?<\/\1>/g, "");
}

/** What a page preloads as a script, and the external scripts it runs as it is read, in order. */
export function scriptLists(page) {
  const read = live(page);
  const preloads = [...read.matchAll(/<link\b([^>]*)>/g)]
    .map((m) => m[1])
    .filter((a) => /\brel="preload"/.test(a) && /\bas="script"/.test(a))
    .map((a) => ({ href: a.match(/\bhref="([^"]*)"/)?.[1], cors: /\bcrossorigin\b/.test(a) }));
  // A module is fetched in CORS mode, as if it had crossorigin; one of another type never runs
  const scripts = [...read.matchAll(/<script\b([^>]*)>/g)]
    .map((m) => m[1])
    .filter((a) => /\bsrc="/.test(a))
    .map((a) => ({
      href: a.match(/\bsrc="([^"]*)"/)[1],
      cors: /\bcrossorigin\b/.test(a) || /\btype="module"/.test(a),
      runs: !/\bnomodule\b/.test(a) && !/\btype="(?!module"|text\/javascript")/.test(a)
    }));
  return { preloads, scripts };
}

/**
 * What is wrong with a page's preloads: a script not asked for early, one asked for at another address, in another
 * CORS mode, or in another order, and a preload nothing runs.
 */
export function preloadProblems(page) {
  const { preloads, scripts } = scriptLists(page);
  const problems = [];
  const asked = new Set(preloads.map((p) => p.href));
  const run = new Set(scripts.map((s) => s.href));
  for (const s of scripts) if (!asked.has(s.href)) problems.push(`${s.href} is not preloaded`);
  for (const p of preloads) if (!run.has(p.href)) problems.push(`${p.href} is preloaded and never run`);
  for (const s of scripts) if (!s.runs && asked.has(s.href)) problems.push(`${s.href} is preloaded and never runs here`);
  // The request mode of each preload must be its own script's, both ways
  const mode = new Map(scripts.map((s) => [s.href, s.cors]));
  for (const p of preloads) if (mode.has(p.href) && p.cors !== mode.get(p.href)) problems.push(`${p.href} is preloaded ${p.cors ? "with" : "without"} crossorigin, which the <script> is not`);
  const order = (list) => list.map((x) => x.href).filter((h) => asked.has(h) && run.has(h)).join("\n");
  if (order(preloads) !== order(scripts)) problems.push("the preloads are not in the order the scripts run");
  return problems;
}

test("every script is asked for early, at its own address, in order, the first first, and nothing else", () => {
  const { preloads, scripts } = scriptLists(html);
  assert.ok(scripts.length >= 3, `control: the page runs its scripts (${scripts.length})`);
  assert.match(scripts[0].href, /^js\/boot-head\.js\?v=/, "control: boot-head.js is the first");
  assert.ok(scripts.some((s) => /^js\/bundles\/core\.js\?v=/.test(s.href)), "control: the core bundle is among them");
  assert.deepEqual(preloadProblems(html), []);
  assert.equal(preloads.length, scripts.length);
  assert.equal(preloads[0].href, scripts[0].href, "boot-head.js is asked for before the bundle");
});

/**
 * Where a page's requests are made: its CSP <meta>, the first and last script preload and stylesheet, and the first
 * script that stops the parser (one without async or defer, as boot-head.js is). -1 for what it has none of.
 */
export function preloadPlace(page) {
  const read = live(page);
  const at = (re) => [...read.matchAll(re)].map((m) => m.index);
  const span = (list) => ({ first: list.length ? Math.min(...list) : -1, last: list.length ? Math.max(...list) : -1 });
  const blocking = [...read.matchAll(/<script\b([^>]*)>/g)].filter((m) => /\bsrc="/.test(m[1]) && !/\b(async|defer)\b|\btype="module"/.test(m[1]));
  return {
    csp: read.search(/<meta\b[^>]*http-equiv="Content-Security-Policy"/i),
    preloads: span(at(/<link\b[^>]*\brel="preload"[^>]*\bas="script"[^>]*>/g)),
    styles: span(at(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)),
    firstScript: blocking.length ? blocking[0].index : -1
  };
}

/** What is wrong with where a page asks: a request before the policy, or one the first script holds back. */
export function placeProblems(at) {
  const problems = [];
  for (const kind of ["preloads", "styles"]) {
    if (at[kind].first < 0) continue;
    if (at.csp >= 0 && at[kind].first < at.csp) problems.push(`${kind} before the CSP <meta>: asked for outside the policy`);
    if (at.firstScript >= 0 && at[kind].last > at.firstScript) problems.push(`${kind} after the first script: asked for only once it has arrived and run`);
  }
  return problems;
}

test("the preloads and the stylesheet are asked for under the policy, before the first script stops the parser", () => {
  const at = preloadPlace(html);
  assert.ok(at.csp > 0 && at.preloads.first > 0 && at.styles.first > 0 && at.firstScript > 0, `control: all of them are found (${JSON.stringify(at)})`);
  assert.deepEqual(placeProblems(at), []);
});

test("site-version.js stays in <head> and runs before the first frame, not deferred", () => {
  const head = html.slice(0, html.indexOf("</head>"));
  const tag = head.match(/<script\b[^>]*\bsrc="js\/site-version\.js[^>]*>/);
  assert.ok(tag, "control: site-version.js is in <head>");
  assert.doesNotMatch(tag[0], /\b(defer|async)\b/, "it paints the design before the first frame");
});

test("the place check finds a preload above the policy, one after the first script, a stylesheet held back, and reads comments as the parser does", () => {
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'" />`;
  const css = `<link rel="stylesheet" href="css/a.css?v=1" />`;
  const l = `<link rel="preload" href="js/b.js?v=1" as="script" />`;
  const first = `<script src="js/a.js?v=1"></script>`;
  const page = (head) => `<html><head>${head}</head><body><script src="js/b.js?v=1"></script></body></html>`;
  assert.deepEqual(placeProblems(preloadPlace(page(csp + css + l + first))), [], "control: a page that is right passes");
  assert.deepEqual(placeProblems(preloadPlace(page(l + csp + css + first))), ["preloads before the CSP <meta>: asked for outside the policy"]);
  assert.deepEqual(placeProblems(preloadPlace(page(csp + css + first + l))), ["preloads after the first script: asked for only once it has arrived and run"]);
  assert.deepEqual(placeProblems(preloadPlace(page(csp + l + first + css))), ["styles after the first script: asked for only once it has arrived and run"]);
  assert.deepEqual(placeProblems(preloadPlace(page(csp + css + `<!-- ${first} -->` + l + first))), [], "a script commented out stops nothing");
  assert.deepEqual(placeProblems(preloadPlace(page(csp + css + `<script defer src="js/c.js"></script>` + l + first))), [], "a deferred script stops nothing");
});

// The check itself, on pages that are wrong: it must say so for each.
test("the check finds a script not preloaded, one preloaded at an old ?v=, one out of order, and one with another CORS mode", () => {
  const page = (head, body) => `<html><head>${head}</head><body>${body}</body></html>`;
  const s = (src) => `<script src="${src}"></script>`;
  const l = (href, extra = "") => `<link rel="preload" href="${href}" as="script"${extra} />`;
  const right = page(l("js/a.js?v=1") + l("js/b.js?v=1"), s("js/a.js?v=1") + s("js/b.js?v=1"));
  assert.deepEqual(preloadProblems(right), [], "control: a page that is right passes");
  assert.deepEqual(preloadProblems(page(l("js/a.js?v=1"), s("js/a.js?v=1") + s("js/b.js?v=1"))), ["js/b.js?v=1 is not preloaded"]);
  assert.deepEqual(preloadProblems(page(l("js/a.js?v=1") + l("js/b.js?v=0"), s("js/a.js?v=1") + s("js/b.js?v=1"))), [
    "js/b.js?v=1 is not preloaded",
    "js/b.js?v=0 is preloaded and never run"
  ]);
  assert.deepEqual(preloadProblems(page(l("js/b.js?v=1") + l("js/a.js?v=1"), s("js/a.js?v=1") + s("js/b.js?v=1"))), ["the preloads are not in the order the scripts run"]);
  assert.deepEqual(preloadProblems(page(l("js/a.js?v=1", " crossorigin") + l("js/b.js?v=1"), s("js/a.js?v=1") + s("js/b.js?v=1"))), [
    "js/a.js?v=1 is preloaded with crossorigin, which the <script> is not"
  ]);
  // The first script too, and a head script like any other
  const head = `<html><head>${l("js/h.js?v=1") + l("js/b.js?v=1")}<script src="js/first.js"></script><script src="js/h.js?v=1"></script></head><body>${s("js/b.js?v=1")}</body></html>`;
  assert.deepEqual(preloadProblems(head), ["js/first.js is not preloaded"]);
  assert.deepEqual(preloadProblems(head.replace(l("js/h.js?v=1"), l("js/first.js") + l("js/h.js?v=1"))), [], "control: all three asked for, in order");
  assert.deepEqual(preloadProblems(head.replace(l("js/h.js?v=1") + l("js/b.js?v=1"), l("js/h.js?v=1") + l("js/b.js?v=1") + l("js/first.js"))), ["the preloads are not in the order the scripts run"], "the first asked for last");
});

// What the parser never runs, or fetches in another mode, read as the parser reads it (review of PR #42, rt4)
test("the check reads the markup as the parser does: a tag commented out, a module, a script with crossorigin, one inside a template", () => {
  const page = (head, body) => `<html><head>${head}</head><body>${body}</body></html>`;
  const s = (src, extra = "") => `<script src="${src}"${extra}></script>`;
  const l = (href, extra = "") => `<link rel="preload" href="${href}" as="script"${extra} />`;
  const both = l("js/a.js?v=1") + l("js/b.js?v=1");
  assert.deepEqual(preloadProblems(page(both, s("js/a.js?v=1") + `<!-- ${s("js/b.js?v=1")} -->`)), ["js/b.js?v=1 is preloaded and never run"]);
  assert.deepEqual(preloadProblems(page(l("js/a.js?v=1") + `<!-- ${l("js/b.js?v=1")} -->`, s("js/a.js?v=1") + s("js/b.js?v=1"))), ["js/b.js?v=1 is not preloaded"]);
  assert.deepEqual(preloadProblems(page(both, s("js/a.js?v=1") + `<template>${s("js/b.js?v=1")}</template>`)), ["js/b.js?v=1 is preloaded and never run"]);
  assert.deepEqual(preloadProblems(page(both, s("js/a.js?v=1") + s("js/b.js?v=1", ' type="module"'))), ["js/b.js?v=1 is preloaded without crossorigin, which the <script> is not"]);
  assert.deepEqual(preloadProblems(page(both, s("js/a.js?v=1") + s("js/b.js?v=1", " crossorigin"))), ["js/b.js?v=1 is preloaded without crossorigin, which the <script> is not"]);
  assert.deepEqual(preloadProblems(page(both, s("js/a.js?v=1") + s("js/b.js?v=1", ' type="text/plain"'))), ["js/b.js?v=1 is preloaded and never runs here"]);
  assert.deepEqual(preloadProblems(page(both, s("js/a.js?v=1") + s("js/b.js?v=1", " defer"))), [], "control: a deferred script uses its preload");
});

// The exercise runtime is named in a <template> (js/runtime-loader.js fetches it once the app is ready): the parser
// never runs it, so preloading it would download it in the first load's way, which is what the split is for.
test("the lazy exercise runtime is neither run nor preloaded by the markup", () => {
  const { preloads, scripts } = scriptLists(html);
  const lazy = (list) => list.filter((x) => /^js\/bundles\/practice\.js/.test(x.href));
  assert.match(html, /<template id="vt-lazy-practice"><script src="js\/bundles\/practice\.js\?v=[0-9a-f]{16}"><\/script><\/template>/, "control: the page names it");
  assert.deepEqual({ run: lazy(scripts), preloaded: lazy(preloads) }, { run: [], preloaded: [] });
});
