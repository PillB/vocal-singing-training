#!/usr/bin/env node
/**
 * Every /v1 route the site calls must exist on the live worker.
 *
 * Why. /v1/health can answer 200 from a worker months behind main. On
 * 2026-12-01 the production worker passed its health check while /v1/events,
 * /v1/reports/mine and /v1/geo answered 404, because main had added them and
 * that worker was never redeployed. The site's statistics, "my reports" and
 * region check failed there without a word. A probe of one route cannot see
 * that. A probe of every route the shipped scripts call can.
 *
 * How. The routes come from the shipped scripts themselves (js/ and inline
 * <script> in the pages), so a new call in the site is probed from the day it
 * ships, with no list to keep. Each is asked with an anonymous GET. On main's
 * worker that request never reaches a handler that writes: a GET to a POST
 * route is 405, a signed-in route is 401, and the open ones only read
 * (tests/node/worker-routes.test.mjs proves this on main's router, write by
 * write). The only answer that means "this worker does not have the route" is
 * 404, so that is the failure. A path ending in "/" is the start of a path
 * built at run time (/v1/admin/ + a name) and is left out.
 *
 * usage: node qa/worker-routes.mjs <worker base URL>
 *   exit 0: every route answered; 1: a route is missing or did not answer;
 *   2: usage.
 */
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Inline scripts the browser runs (no type, a JavaScript type or a module). */
const RUNS = /^(text\/javascript|application\/javascript|module)?$/;

/**
 * The scripts the site ships: every .js under js/, and the runnable inline
 * scripts of each top-level page.
 * @param {string} root Repository root.
 * @returns {Object<string, string>} Source by file (inline scripts as page#inline-N).
 */
export function siteScripts(root) {
  const out = {};
  const visit = (dir) => {
    for (const item of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir + "/" + item.name;
      // js/bundles is the same code minified (qa/build-bundles.mjs, whose --check holds it to these sources), as
      // qa/promise-scan.mjs shippedScripts reads it
      if (item.isDirectory()) {
        if (rel !== "js/bundles") visit(rel);
      } else if (item.name.endsWith(".js")) out[rel] = readFileSync(path.join(root, rel), "utf8");
    }
  };
  visit("js");
  for (const page of readdirSync(root).filter((f) => f.endsWith(".html")).sort()) {
    const html = readFileSync(path.join(root, page), "utf8");
    [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)([^>]*)>([\s\S]*?)<\/script>/gi)].forEach(([, attrs, code], i) => {
      const type = (/\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] || "").toLowerCase();
      if (code.trim() && RUNS.test(type)) out[`${page}#inline-${i + 1}`] = code;
    });
  }
  return out;
}

/**
 * The /v1 routes a source calls: a path that opens a string or template
 * literal, or follows a template's ${base}. Comments that name a route
 * ("GET /v1/geo") do not count, and paths built at run time are left out.
 * @param {string} source Script source.
 * @returns {string[]} Routes, unsorted, possibly repeated.
 */
export function routesIn(source) {
  return [...source.matchAll(/["'`}](\/v1\/[A-Za-z0-9_.\/-]*)/g)].map((m) => m[1]).filter((r) => !r.endsWith("/"));
}

/**
 * Every /v1 route the shipped site calls, once each, sorted.
 * @param {string} root Repository root.
 * @returns {string[]} Routes.
 */
export function siteRoutes(root) {
  return [...new Set(Object.values(siteScripts(root)).flatMap(routesIn))].sort();
}

/**
 * Ask each route with an anonymous GET and report the ones the worker lacks.
 * @param {string} base Worker base URL, no trailing slash needed.
 * @param {string[]} routes Routes to ask.
 * @param {{fetchImpl?: typeof fetch, timeoutMs?: number}} [options] Injectables.
 * @returns {Promise<{route: string, status: number|string}[]>} Missing or unanswered routes.
 */
export async function missingRoutes(base, routes, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const missing = [];
  for (const route of routes) {
    let status;
    try {
      const res = await fetchImpl(base.replace(/\/+$/, "") + route, {
        method: "GET", credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(options.timeoutMs || 15000)
      });
      status = res.status;
      await res.body?.cancel?.();
    } catch (error) {
      status = `no answer (${error.name})`;
    }
    if (status === 404 || typeof status === "string") missing.push({ route, status });
  }
  return missing;
}

async function main(argv) {
  const base = argv[2];
  if (!base || !/^https?:\/\//.test(base)) {
    console.error("usage: node qa/worker-routes.mjs <worker base URL>");
    return 2;
  }
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const routes = siteRoutes(root);
  const missing = await missingRoutes(base, routes);
  if (missing.length) {
    console.log(`${missing.length} of the ${routes.length} routes the site calls are missing on this worker: ${missing.map((m) => `${m.route} (${m.status})`).join(", ")}. The worker is behind main: redeploy it (docs/53).`);
    return 1;
  }
  console.log(`All ${routes.length} routes the site calls answered.`);
  return 0;
}

// Real paths on both sides: Node runs a script reached through a symlink from its real path.
if (process.argv[1] && realpathSync(path.resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv);
}
