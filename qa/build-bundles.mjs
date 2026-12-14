/**
 * The app's scripts as a few bundles (qa/bundles.json), built with esbuild.
 *
 * index.html used to run 57 scripts, one request and one parse each: 983 KB
 * of gzip, ready after 8.9 s on Lighthouse's slow 4G with a 4x slower CPU
 * (qa/perf-budget.mjs). Built here, the page runs one "core" bundle where the
 * scripts ran, and fetches the exercise runtime ("practice") once the app is
 * ready, or as soon as an exercise is opened (js/runtime-loader.js).
 *
 *   node qa/build-bundles.mjs           # write js/bundles/*.js, their ?v= in the pages, the manifest
 *   node qa/build-bundles.mjs --check   # fail if any of those differs from what the sources build to
 *
 * npm run assets:bump runs it before qa/asset-versions.mjs --bump, and npm run
 * lint runs --check, so a source edited without a rebuild fails CI by name.
 *
 * HOW A BUNDLE IS MADE. Each member is minified on its own (esbuild transform:
 * whitespace, syntax and the names local to the member; a script's own
 * top-level names are never renamed, and every member is one IIFE, so none
 * exist) and the members are joined in the order qa/bundles.json lists them,
 * which is the order index.html loaded them in. Each runs inside its own
 * try/catch: a member that throws as it loads is reported as an uncaught error
 * (window.reportError: the window's error listeners see it, as they saw a
 * failing script) and the members after it still run, as the scripts after a
 * failing one did. A member that does not parse fails the build, not the page.
 * Each member starts with a marker comment, /*! vt:member js/app.js *\/, so a
 * test can find, replace or drop one member of the bundle the browser runs
 * (tests/helpers/bundles.js), and a stack trace can be traced to its file.
 *
 * THE VERSION IS THE CONTENT. A bundle is served as js/bundles/<name>.js?v=<the
 * first 16 hex of the sha256 of its bytes>, the hash qa/asset-manifest.json
 * records for every asset, so a version can never name two contents
 * (qa/asset-versions.mjs) and the path stays one file in the tree instead of a
 * new file per build. GitHub Pages ignores the query and caches every file for
 * ten minutes either way; the query is what makes a browser fetch the new copy.
 *
 * ONE BUILD AT A TIME. The address does not name the content to the server,
 * so a tab opened before a deploy that fetches the exercise runtime after it
 * gets the new runtime to run against the old app. Every script bundle
 * records its build, window.VTBuild.<name> = <id>, the id hashing the
 * configuration and every script bundle's members as built, and a lazy
 * bundle runs its members only when the page bundles that ran are of its
 * build; otherwise nothing of it runs, and js/runtime-loader.js asks the
 * visitor to reload. The cost: a change to one script bundle re-versions
 * them all, so a deploy that changes only the runtime is downloaded again
 * with the core.
 *
 * DETERMINISM. Same sources, same esbuild (pinned exactly in package.json),
 * same bytes, on any machine: the drift check compares bytes.
 */
import { transform } from "esbuild";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashOf, sitePages } from "./asset-versions.mjs";

const HERE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CONFIG = "qa/bundles.json";
const MANIFEST = "qa/asset-manifest.json";
const LOADS = new Set(["page", "lazy"]);
// Each kind of bundle: where its members live and where it is written
export const KINDS = Object.freeze({
  js: { dir: "js", out: "js/bundles", ext: ".js", loader: "js" },
  css: { dir: "css", out: "css/bundles", ext: ".css", loader: "css" }
});
// What a member that throws as it loads does: report it as the uncaught error it would have been, then go on.
export const REPORT = "window.reportError?reportError(e):setTimeout(function(){throw e})";

const kindOf = (bundle) => KINDS[bundle.kind || "js"];

/** The address a page loads a bundle at, without its version. */
export const bundlePath = (bundle) => `${kindOf(bundle).out}/${bundle.name}${kindOf(bundle).ext}`;

/** What is wrong with a bundle configuration; empty when it can be built. */
export function configProblems(cfg, exists = () => true) {
  if (!cfg || !Array.isArray(cfg.bundles) || !cfg.bundles.length) return ["qa/bundles.json lists no bundles"];
  const seen = new Map();
  const names = new Set();
  return cfg.bundles.flatMap((b) => bundleProblems(b, names, seen, exists));
}

/** What is wrong with one bundle: its name, its kind, how it loads, its members. */
function bundleProblems(b, names, seen, exists) {
  const problems = [];
  if (!/^[a-z][a-z0-9-]*$/.test(b.name || "")) problems.push(`bundle name ${JSON.stringify(b.name)} is not a plain lower-case name`);
  if (names.has(b.name)) problems.push(`bundle ${b.name} is listed twice`);
  names.add(b.name);
  if (!kindOf(b)) return [...problems, `bundle ${b.name} is of kind "${b.kind}"; expected one of ${Object.keys(KINDS).join(", ")}`];
  // A stylesheet has no lazy form: the page needs its rules before it paints
  const loads = b.kind === "css" ? ["page"] : [...LOADS];
  if (!loads.includes(b.load)) problems.push(`bundle ${b.name} loads "${b.load}"; expected ${loads.join(" or ")}`);
  if (!Array.isArray(b.members) || !b.members.length) problems.push(`bundle ${b.name} has no members`);
  for (const m of b.members || []) problems.push(...memberProblems(m, b, seen, exists));
  return problems;
}

function memberProblems(member, bundle, seen, exists) {
  const k = kindOf(bundle);
  const shape = new RegExp(`^${k.dir}/(?:[\\w-]+/)*[\\w.-]+\\${k.ext}$`);
  if (!shape.test(member) || member.startsWith(k.out + "/")) return [`${member} (in ${bundle.name}) is not a ${k.ext} file under ${k.dir}/ outside ${k.out}/`];
  if (seen.has(member)) return [`${member} is in ${seen.get(member)} and in ${bundle.name}: it would run twice`];
  seen.set(member, bundle.name);
  return exists(member) ? [] : [`${member} (in ${bundle.name}) does not exist`];
}

/**
 * One member, minified: a script inside the try/catch that keeps the members
 * after it running, a stylesheet as it is. Anything esbuild warns about fails
 * the build: an unclosed brace in one stylesheet would otherwise swallow the
 * rules of the next, which were a file of their own until now.
 */
export async function buildMember(file, source, kind = "js") {
  const out = await transform(source, { loader: KINDS[kind].loader, minify: true, legalComments: "none", charset: "utf8", sourcefile: file, logLevel: "silent" });
  if (out.warnings.length) throw new Error(`${file}: ${out.warnings.map((w) => `${w.text} (line ${w.location?.line})`).join("; ")}`);
  if (kind === "css") return `/*! vt:member ${file} */\n${out.code}`;
  // The newline ends a trailing line comment, should a minifier ever leave one
  return `/*! vt:member ${file} */try{${out.code}\n}catch(e){${REPORT}}\n`;
}

/** Where a lazy bundle's members end and the block that holds them closes. */
export const END = "/*! vt:end */";
const NO_STAMP = Object.freeze({ open: "", close: "" });
const isScript = (b) => (b.kind || "js") === "js";

/** The id of one build: the configuration and every script bundle's members as built (bodies, in its order). */
export function buildId(cfg, bodies) {
  return hashOf(JSON.stringify(cfg) + cfg.bundles.map((b, i) => (isScript(b) ? bodies[i] : "")).join(""));
}

/**
 * What a script bundle opens and closes with to record its build: a page bundle sets window.VTBuild.<name>; a lazy
 * one sets its own and holds its members in a block that runs only when every page bundle that ran is of its build.
 */
export function stampOf(bundle, cfg, id) {
  if (!isScript(bundle) || !id) return NO_STAMP;
  const own = `(window.VTBuild=window.VTBuild||{})[${JSON.stringify(bundle.name)}]=${JSON.stringify(id)};`;
  if (bundle.load !== "lazy") return { open: `${own}\n`, close: "" };
  const same = cfg.bundles.filter((b) => b.load === "page" && isScript(b)).map((b) => `VTBuild[${JSON.stringify(b.name)}]===${JSON.stringify(id)}`);
  return { open: `${own}if(${same.join("&&") || "true"}){\n`, close: `${END}}\n` };
}

/** A bundle's members, built and joined: its text without the head. */
export async function bundleBody(bundle, read) {
  const parts = [];
  for (const m of bundle.members) parts.push(await buildMember(m, read(m), bundle.kind || "js"));
  return parts.join("");
}

const headOf = (bundle) =>
  `/*! ${bundlePath(bundle)}: built by qa/build-bundles.mjs from ${CONFIG} (${bundle.members.length} members). Edit the members, then run npm run assets:bump. */\n`;

/** A whole bundle's text, from its members' sources (read(file) gives one), opened and closed by its stamp. */
export async function buildBundle(bundle, read, stamp = NO_STAMP) {
  return headOf(bundle) + stamp.open + (await bundleBody(bundle, read)) + stamp.close;
}

/** The members of a built bundle, in order, as [{ file, code }]: what the marker comments delimit, up to the end mark. */
export function members(text) {
  const marks = [...text.matchAll(/\/\*! vt:member (\S+) \*\//g)];
  const end = text.indexOf(END);
  const stop = end === -1 ? text.length : end;
  return marks.map((m, i) => ({ file: m[1], code: text.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : stop) }));
}

/** Every reference to a bundle in a page given the version it must carry: the page as it should read. */
export function stampPage(html, versions) {
  return html.replace(/\b(src|href)="((?:js|css)\/bundles\/[a-z][a-z0-9-]*\.(?:js|css))(?:\?v=[^"#]*)?"/g, (whole, attr, file) =>
    versions[file] ? `${attr}="${file}?v=${versions[file]}"` : whole
  );
}

/** The markup as the parser runs it: no comments, and nothing inside <template>, which never runs. */
const live = (html) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<template\b[\s\S]*?<\/template>/g, "");

/** The tag that loads a bundle: a script by its src, a stylesheet by its href. */
function tagFor(b) {
  const at = bundlePath(b).replace(/\./g, "\\.");
  return (b.kind || "js") === "css"
    ? new RegExp(`<link\\b(?=[^>]*\\brel="stylesheet")[^>]*\\bhref="${at}\\?v=`, "g")
    : new RegExp(`<script\\b[^>]*\\bsrc="${at}\\?v=`, "g");
}

/**
 * How a page must reference each bundle: a "page" bundle by one tag, a "lazy" one only inside its template, and
 * no member by its own address as well, where it would run twice.
 */
export function placementProblems(html, cfg, page = "index.html") {
  const plain = html.replace(/<!--[\s\S]*?-->/g, "");
  const read = live(plain);
  return cfg.bundles.flatMap((b) => [...bundlePlacement(b, plain, read, page), ...looseMembers(b, plain, page)]);
}

function bundlePlacement(b, plain, read, page) {
  const running = (read.match(tagFor(b)) || []).length;
  const tpl = plain.match(new RegExp(`<template id="vt-lazy-${b.name}">([\\s\\S]*?)</template>`));
  const held = tpl ? (tpl[1].match(tagFor(b)) || []).length : 0;
  if (b.load === "page" && running !== 1) return [`${page} loads ${bundlePath(b)} ${running} times; a page bundle loads once`];
  if (b.load === "lazy" && (running !== 0 || held !== 1)) {
    return [`${page} must hold ${bundlePath(b)} once inside <template id="vt-lazy-${b.name}"> and run it nowhere (found ${held} held, ${running} running)`];
  }
  return [];
}

function looseMembers(b, plain, page) {
  const named = new Set([...plain.matchAll(/\b(?:src|href)="([^"?#]+)/g)].map((m) => m[1]));
  return b.members.filter((m) => named.has(m)).map((m) => `${page} loads ${m} by itself as well as in ${bundlePath(b)}: it would run twice`);
}

/** Everything a build writes, as { files: Map(path -> text), versions: { bundle path -> v } }, from the tree under root. */
export async function build(root = HERE_ROOT) {
  const cfg = JSON.parse(readFileSync(path.join(root, CONFIG), "utf8"));
  const problems = configProblems(cfg, (f) => existsSync(path.join(root, f)));
  if (problems.length) throw new Error(problems.join("\n"));
  const read = (f) => readFileSync(path.join(root, f), "utf8");
  const files = new Map();
  const versions = {};
  const bodies = [];
  for (const b of cfg.bundles) bodies.push(await bundleBody(b, read));
  const id = buildId(cfg, bodies);
  cfg.bundles.forEach((b, i) => {
    const stamp = stampOf(b, cfg, id);
    const text = headOf(b) + stamp.open + bodies[i] + stamp.close;
    versions[bundlePath(b)] = hashOf(text);
    files.set(bundlePath(b), text);
  });
  const manifest = JSON.parse(read(MANIFEST));
  for (const [file, v] of Object.entries(versions)) manifest[file] = { v, sha: v };
  const sorted = Object.fromEntries(Object.keys(manifest).sort().map((k) => [k, manifest[k]]));
  files.set(MANIFEST, JSON.stringify(sorted, null, 2) + "\n");
  for (const page of sitePages(root)) {
    const html = read(page);
    const next = stampPage(html, versions);
    if (next !== html) files.set(page, next);
  }
  const index = files.get(cfg.page) ?? read(cfg.page);
  const placed = placementProblems(index, cfg, cfg.page);
  if (placed.length) throw new Error(placed.join("\n"));
  return { files, versions, cfg, id };
}

/** The paths whose bytes on disk differ from the build's. */
export function drift(root, files) {
  return [...files].filter(([f, text]) => !existsSync(path.join(root, f)) || readFileSync(path.join(root, f), "utf8") !== text).map(([f]) => f);
}

export async function main(args, root = HERE_ROOT) {
  let out;
  try {
    out = await build(root);
  } catch (e) {
    console.error(`BUNDLE ${e.message.split("\n").join("\nBUNDLE ")}`);
    return 1;
  }
  const stale = drift(root, out.files);
  const sizes = out.cfg.bundles.map((b) => `${bundlePath(b)} ${(out.files.get(bundlePath(b)).length / 1024).toFixed(0)} KB`).join(", ");
  if (args.includes("--check")) {
    for (const f of stale) console.error(`BUNDLE ${f} is not what the sources build to (run: npm run assets:bump)`);
    if (!stale.length) console.log(`PASS: the bundles, their ?v= and the manifest match the sources (${sizes}).`);
    return stale.length ? 1 : 0;
  }
  for (const f of stale) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), out.files.get(f));
  }
  console.log(`Built ${sizes}; ${stale.length} file(s) written.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
