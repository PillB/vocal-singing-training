// QA-98. The state-machine atlas (docs/64-STATE-MACHINES-BY-SUBSYSTEM.md and docs/state-machines/*.md) is prose,
// and prose drifts from the code without anyone noticing: the readers who built its inventory found keys filed
// under files that never touch them, a handler that is an object, a D1 table cited in a file that does not name
// it, and line numbers off by hundreds. docs/state-machines/inventory.json is the atlas as data: for every state
// owner (a "### <ID>." section with its diagram) the files it lives in, its storage keys, the events it listens
// to or sends, the handlers it names and the state ids of its diagram. This test holds the inventory to the code:
//   (a) every vt_* key the client code uses (js/**/*.js and the root *.html pages), whether a literal, a prefix a
//       key is built from ("vt_x_" + id, `vt_x_${id}`) or a key a regular expression matches, is held by an owner
//       or listed in keysNotOwned with a reason; a pattern it cannot expand is reported, never skipped;
//   (b) every key the inventory lists occurs, outside comments, in the file it names, in the form its area says:
//       a D1 table in that file's SQL, a memory variable declared, a key or a row's key inside a string;
//   (c) every event it lists is listened to, dispatched, subscribed to, sent, routed or requested in its file, and
//       the worker's own router serves every route it lists, with that method (asked through handleRequest);
//   (d) every handler it lists is defined (not only called) in its file;
//   (e) every file it names exists;
//   (f) every owner's heading is in its doc, the state ids of each mermaid block under it (up to the next heading
//       of the same or a higher level) are the inventory's, and no state diagram lies outside every owner;
// and to the docs, so that an entry cannot be dropped from the inventory while the doc still names it:
//   (g) every "### <ID>." heading is an owner's; every row of a doc's summary table is an owner's, and the files and
//       storage keys the row names are in that owner's lists; every handler and event a section names in code
//       format, and the files of that section define or handle, is in that owner's lists;
//   (h) no owner lists fewer keys, events or handlers than its floor in FLOORS below, so that dropping an entry the
//       doc does not name takes an edit to this file too.
// Each check runs once on the repository and once on an altered copy held in memory, which must report exactly
// the defect planted, so that none of them passes because it cannot fail. Renaming a key, an event, a handler
// or a state on one side only turns this red; docs/64's "Keeping the atlas true" says how to update both.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tokenize } from "espree";
import { handleRequest } from "../../workers/entitlements/src/index.js";
import { resetSchemaMemo } from "../../workers/entitlements/src/db.js";
import { createAccountEnv } from "../../workers/entitlements/test/fixtures.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const INVENTORY = "docs/state-machines/inventory.json";
export const SCHEMA = "workers/entitlements/src/schema.js";
export const AREAS = ["localStorage", "sessionStorage", "indexedDB", "memory", "d1", "d1Row", "kv"];
export const KINDS = ["listens", "dispatches", "route", "callback", "beacon", "observer", "trigger"];

/** A reader of repository files by path, cached; null for a file that is not there. */
export function repoReader(root = ROOT) {
  const cache = new Map();
  return (file) => {
    if (!cache.has(file)) {
      const full = path.join(root, file);
      cache.set(file, existsSync(full) ? readFileSync(full, "utf8") : null);
    }
    return cache.get(file);
  };
}

/** The same reader with some files replaced: an altered copy held in memory, for a control. */
export function withFiles(read, changes) {
  return (file) => (Object.hasOwn(changes, file) ? changes[file] : read(file));
}

/** The client code keys are looked for in: every script under js/ (js/scenes/ too) and the root's pages. */
export function clientFiles(root = ROOT) {
  const scripts = [];
  const walk = (dir) => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (rel.endsWith(".js")) scripts.push(rel);
    }
  };
  walk("js");
  const pages = readdirSync(root).filter((f) => f.endsWith(".html"));
  return [...scripts.sort(), ...pages.sort()];
}

/** The atlas's documents: the index and every file under docs/state-machines/. */
export function atlasDocs(root = ROOT) {
  const dir = "docs/state-machines";
  const parts = readdirSync(path.join(root, dir)).filter((f) => f.endsWith(".md")).sort();
  return ["docs/64-STATE-MACHINES-BY-SUBSYSTEM.md", ...parts.map((f) => `${dir}/${f}`)];
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isScript = (file) => /\.[mc]?js$/.test(file);

function tokenizeAny(text) {
  const options = { ecmaVersion: "latest", comment: true, range: true };
  try {
    return tokenize(text, { ...options, sourceType: "module" });
  } catch {
    return tokenize(text, { ...options, sourceType: "script" });
  }
}

const lexed = new Map();
/** A script's tokens, and its text with every comment blanked out (line breaks kept, so offsets hold). */
export function lex(text) {
  if (!lexed.has(text)) {
    const tokens = tokenizeAny(text);
    let code = "";
    let at = 0;
    for (const c of tokens.comments) {
      code += text.slice(at, c.range[0]) + text.slice(c.range[0], c.range[1]).replace(/[^\n]/g, " ");
      at = c.range[1];
    }
    lexed.set(text, { tokens, code: code + text.slice(at) });
  }
  return lexed.get(text);
}

/** A file's text with its comments blanked (a script), or as it is (a page, YAML, shell). */
export function codeOf(file, text) {
  return isScript(file) ? lex(text).code : text;
}

const STRINGISH = new Set(["String", "Template"]);
/** A string token's text without its quotes, or a template part's without its backtick, } or ${. */
function stringText(token) {
  return token.type === "String" ? token.value.slice(1, -1) : token.value.replace(/^[`}]/, "").replace(/(?:\$\{|`)$/, "");
}

/** A word as a whole: not inside a longer identifier (a word ending in ":", "_" or "}" needs no boundary after it). */
function wordRe(word) {
  const tail = /[\w$]$/.test(word) ? "(?![\\w$])" : "";
  return new RegExp(`(?<![\\w$])${escapeRe(word)}${tail}`);
}

/** Whether a word occurs whole in code. */
export function wordIn(code, word) {
  return wordRe(word).test(code);
}

// ---------------------------------------------------------------------------------------------------------------
// (a) and (b): storage keys.

/** The vt_* keys in a string's text: a key, or a prefix when it ends in "_" or the string goes on with + or ${. */
export function keysInLiteral(body, continued) {
  return [...body.matchAll(/(?<![A-Za-z0-9])vt_\w*/g)].map((m) => {
    const open = continued && m.index + m[0].length === body.length;
    return { key: m[0], form: m[0].endsWith("_") || open ? "prefix" : "literal" };
  });
}

/** A key written with (?:a|b) groups, as every key it matches; null when it holds anything else. */
export function expandAlternation(s) {
  const group = /\(\?:([\w|]*)\)/.exec(s);
  if (!group) return /^\w+$/.test(s) ? [s] : null;
  const out = [];
  for (const alt of group[1].split("|")) {
    const more = expandAlternation(s.slice(0, group.index) + alt + s.slice(group.index + group[0].length));
    if (!more) return null;
    out.push(...more);
  }
  return out;
}

/** The vt_* keys a regular expression matches: expanded when it can be, "unexpanded" when it cannot. */
export function keysInPattern(pattern) {
  return [...pattern.matchAll(/(?<![A-Za-z0-9])vt_[\w(?:|)]*/g)].flatMap((m) => {
    const keys = expandAlternation(m[0]);
    if (!keys) return [{ key: m[0], form: "unexpanded", pattern }];
    const after = pattern[m.index + m[0].length];
    const closed = after === undefined || after === "$";
    return keys.map((key) => ({ key, form: closed && !key.endsWith("_") ? "pattern" : "prefix", pattern }));
  });
}

function keysInToken(token, next) {
  if (token.type === "String") return keysInLiteral(stringText(token), next?.value === "+");
  if (token.type === "Template") return keysInLiteral(stringText(token), token.value.endsWith("${"));
  if (token.type === "RegularExpression") return keysInPattern(token.regex.pattern);
  return [];
}

/** Every vt_* key a file's code uses (comments left out), with how it is written. */
export function keysIn(file, text) {
  if (text === null) return [];
  if (!isScript(file)) return keysInLiteral(text, false);
  const { tokens } = lex(text);
  return tokens.flatMap((t, i) => keysInToken(t, tokens[i + 1]));
}

/** Every key an owner holds or keysNotOwned lists. */
export function listedKeys(inventory) {
  return new Set([...inventory.owners.flatMap((o) => o.storageKeys.map((k) => k.key)), ...inventory.keysNotOwned.map((k) => k.key)]);
}

function describeKey(k) {
  if (k.form === "prefix") return `key prefix "${k.key}" (${k.pattern ? `matched by /${k.pattern}/` : "a key is built from it"})`;
  if (k.form === "pattern") return `key "${k.key}" (matched by /${k.pattern}/)`;
  return `key "${k.key}"`;
}

/** (a) The vt_* keys the client code uses that no owner holds and keysNotOwned does not list. */
export function unlistedKeys(inventory, read, files) {
  const listed = listedKeys(inventory);
  const out = new Set();
  for (const file of files) {
    for (const k of keysIn(file, read(file))) {
      if (k.form === "unexpanded") out.add(`${file}: /${k.pattern}/ builds vt_* keys this test cannot expand; write the alternatives as (?:a|b) groups`);
      else if (!listed.has(k.key)) out.add(`${file}: ${describeKey(k)} is in no owner of ${INVENTORY} and not in keysNotOwned`);
    }
  }
  return [...out];
}

const SQL_BEFORE = "\\b(?:FROM|INTO|UPDATE|JOIN|TABLE(?:\\s+IF\\s+(?:NOT\\s+)?EXISTS)?)\\s+";
/**
 * A d1 table: named in the file's SQL, or as the table of a sweep target (["table", where, bound]). The keywords
 * are matched in capitals, as the worker writes its SQL, so that an English string ("read from progress") is not SQL.
 */
function tableNamed(tokens, name) {
  const sql = new RegExp(`${SQL_BEFORE}${escapeRe(name)}(?![\\w$])`);
  return tokens.some((t, i) => STRINGISH.has(t.type) && (sql.test(t.value) || (stringText(t) === name && tokens[i - 1]?.value === "[")));
}

/** A key inside a string or a template's text, as a whole word. */
function inString(tokens, name) {
  const re = wordRe(name);
  return tokens.some((t) => STRINGISH.has(t.type) && re.test(stringText(t)));
}

const identifierWhere = (tokens, name, where) => tokens.some((t, i) => t.type === "Identifier" && t.value === name && where(i));
const isMember = (tokens, i) => tokens[i - 1]?.value === ".";
const isPropertyKey = (tokens, i) => tokens[i + 1]?.value === ":" && ["{", ","].includes(tokens[i - 1]?.value);
const isDeclared = (tokens, i) => ["let", "const", "var"].includes(tokens[i - 1]?.value);
const isAssignedProperty = (tokens, i) => isMember(tokens, i) && tokens[i + 1]?.value === "=";

/** A memory variable: declared with let, const or var; "a.b" is a's declaration with b as its property. */
function declared(tokens, name) {
  const [base, field] = name.split(".");
  if (!identifierWhere(tokens, base, (i) => isDeclared(tokens, i))) return false;
  return !field || identifierWhere(tokens, field, (i) => isPropertyKey(tokens, i) || isAssignedProperty(tokens, i));
}

/** How each area's key is found in a script's tokens (vt_* keys are read by keysIn whatever their area). */
export const KEY_FOUND = {
  localStorage: inString,
  sessionStorage: inString,
  indexedDB: (tokens, name) => inString(tokens, name) || identifierWhere(tokens, name, (i) => isMember(tokens, i) || isPropertyKey(tokens, i)),
  memory: declared,
  d1: tableNamed,
  d1Row: inString,
  kv: (tokens, name) => inString(tokens, name) || identifierWhere(tokens, name, (i) => isMember(tokens, i))
};
const KEY_AS = {
  localStorage: "a key",
  sessionStorage: "a key",
  indexedDB: "a string or a property",
  memory: "a declaration",
  d1: "a table in its SQL",
  d1Row: "a string",
  kv: "a string or a binding"
};

/** Whether a key occurs in a file's code in its area's form: through keysIn for a vt_* key, by KEY_FOUND else. */
export function keyOccurs(key, area, file, text) {
  if (key.startsWith("vt_")) return keysIn(file, text).some((k) => k.key === key);
  if (!isScript(file)) return wordIn(text, key);
  return (KEY_FOUND[area] || inString)(lex(text).tokens, key);
}

/** (b) The listed keys that do not occur in the file the inventory names for them. */
export function absentKeys(inventory, read) {
  const out = [];
  const absent = (k, file) => read(file) !== null && !keyOccurs(k.key, k.area, file, read(file));
  for (const o of inventory.owners) {
    for (const k of o.storageKeys) {
      if (absent(k, k.file)) out.push(`${o.doc} ${o.id}: key "${k.key}" (${k.area}) does not occur in ${k.file} as ${KEY_AS[k.area]}`);
    }
  }
  for (const k of inventory.keysNotOwned) {
    for (const file of k.files) if (absent(k, file)) out.push(`keysNotOwned: key "${k.key}" (${k.area}) does not occur in ${file} as ${KEY_AS[k.area]}`);
  }
  return out;
}

/** The tables the worker's schema creates: what area d1 may name. */
export function schemaTables(read) {
  return new Set([...(read(SCHEMA) || "").matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]));
}

// ---------------------------------------------------------------------------------------------------------------
// (c) events.

const indexed = new Map();
const quotedNames = (text) => [...text.matchAll(/(["'`])(.+?)\1/g)].map((m) => m[2]);
const EACH = /\[([^\]]*)\]\s*\.forEach\s*\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>[^;]{0,200}?addEventListener\s*(?:\?\.)?\(\s*\2\s*,/g;

/**
 * The event names a file's code listens to (addEventListener("name", on<name> = and on<name>:, a list of names each
 * given to addEventListener in a forEach) and dispatches (new CustomEvent, Event or BroadcastChannel("name")).
 */
export function eventIndex(code) {
  if (!indexed.has(code)) {
    const names = (re) => [...code.matchAll(re)].map((m) => m.at(-1));
    const listens = [
      ...names(/addEventListener\s*(?:\?\.)?\(\s*(["'`])(.+?)\1/g),
      ...names(/\.on([A-Za-z][\w$]*)\s*=(?!=)/g),
      ...names(/\bon([A-Za-z][\w$]*)\s*:/g),
      ...[...code.matchAll(EACH)].flatMap((m) => quotedNames(m[1]))
    ];
    const dispatches = names(/\bnew\s+(?:CustomEvent|Event|BroadcastChannel)\s*\(\s*(["'`])(.+?)\1/g);
    indexed.set(code, { listens: new Set(listens), dispatches: new Set(dispatches) });
  }
  return indexed.get(code);
}

function triggerFound(code, name, file) {
  if (file.endsWith(".yml")) {
    const on = /^on:[ \t]*\n((?:[ \t]+.*\n|[ \t]*\n)*)/m.exec(code)?.[1] || "";
    return new RegExp(`^[ \\t]+${escapeRe(name)}:`, "m").test(on);
  }
  return new RegExp(`\\b${escapeRe(name)}\\s*\\([^)]*\\)\\s*\\{`).test(code);
}

/**
 * "METHOD /path": the path as a whole string (or the end of a template, or before a query) in the file, and, in
 * the client, the method in the file. Whether the worker serves that method on that path is asked of the worker
 * itself (unservedRoutes), not read from the router's text.
 */
function routeFound(code, name, file) {
  const [method, route] = name.split(" ");
  const named = new RegExp(`(?<=["'\`}])${escapeRe(route)}(?=["'\`?])`).test(code);
  return named && (file.startsWith("workers/") || new RegExp(`\\b${method}\\b`).test(code));
}

export const EVENT_FOUND = {
  listens: (code, name) => eventIndex(code).listens.has(name),
  dispatches: (code, name) => eventIndex(code).dispatches.has(name),
  callback: (code, name) => new RegExp(`${name.split(".").map(escapeRe).join("\\s*\\??\\.\\s*")}\\s*(?:\\?\\.)?\\s*\\(`).test(code),
  beacon: (code, name) => new RegExp(`\\btrack\\s*(?:\\?\\.)?\\(\\s*(["'\`])${escapeRe(name)}\\1`).test(code),
  observer: (code, name) => new RegExp(`\\bnew\\s+${escapeRe(name)}\\s*\\(`).test(code),
  trigger: triggerFound,
  route: routeFound
};
const VERB = { listens: "listened to", dispatches: "dispatched", route: "routed or requested", callback: "subscribed to", beacon: "sent", observer: "created", trigger: "declared" };

/** (c) The listed events that their file does not listen to, dispatch, route or request. */
export function missingEvents(inventory, read) {
  const out = [];
  for (const o of inventory.owners) {
    for (const e of o.events) {
      const text = read(e.file);
      if (text === null) continue;
      if (!EVENT_FOUND[e.kind]) out.push(`${o.doc} ${o.id}: event "${e.name}" has an unknown kind "${e.kind}"`);
      else if (!EVENT_FOUND[e.kind](codeOf(e.file, text), e.name, e.file)) out.push(`${o.doc} ${o.id}: event "${e.name}" is not ${VERB[e.kind]} in ${e.file}`);
    }
  }
  return out;
}

// A method no route takes: a path the router knows refuses it with 405, a path it does not know answers 404.
export const PROBE_METHOD = "PROBE";

async function routeVerdict(answer, name) {
  const [method, route] = name.split(" ");
  const probe = await answer(PROBE_METHOD, route);
  if (probe.status !== 405) return `does not route ${route} (a ${PROBE_METHOD} is answered ${probe.status} ${probe.reason}, not 405)`;
  const asked = await answer(method, route);
  return asked.status === 405 ? `refuses ${name} with 405 ${asked.reason}` : null;
}

/** (c) The listed routes, the client's and the worker's, that the worker's router does not serve with their method. */
export async function unservedRoutes(inventory, answer) {
  const verdicts = new Map();
  const out = [];
  for (const o of inventory.owners) {
    for (const e of o.events.filter((x) => x.kind === "route")) {
      if (!verdicts.has(e.name)) verdicts.set(e.name, await routeVerdict(answer, e.name));
      const verdict = verdicts.get(e.name);
      if (verdict) out.push(`${o.doc} ${o.id}: the worker ${verdict}; ${e.file} names "${e.name}"`);
    }
  }
  return out;
}

const refuseNetwork = async (url) => {
  throw new Error(`no network in this test: ${url}`);
};

/** Runs work with the global fetch refusing every request too, for code that does not take fetchImpl. */
async function withoutNetwork(work) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = refuseNetwork;
  try {
    return await work();
  } finally {
    globalThis.fetch = realFetch;
  }
}

/** The worker's answer to one request, through handleRequest with the test suite's in-memory D1 and KV. */
export async function workerAnswer(method, route) {
  resetSchemaMemo();
  const body = method === "GET" ? undefined : "{}";
  const request = new Request(`https://entitlements.test${route}`, { method, body, headers: body ? { "content-type": "application/json" } : {} });
  const response = await handleRequest(request, createAccountEnv(), { now: 1800000000, fetchImpl: refuseNetwork });
  const reason = (await response.json().catch(() => null))?.reason ?? "";
  return { status: response.status, reason };
}

/** A worker held in memory: each path with the methods it takes, answered the way the real router answers. */
export function fakeRouter(table) {
  return async (method, route) => {
    if (!Object.hasOwn(table, route)) return { status: 404, reason: "not_found" };
    return table[route].includes(method) ? { status: 401, reason: "no_session" } : { status: 405, reason: "method_not_allowed" };
  };
}

// ---------------------------------------------------------------------------------------------------------------
// (d) handlers.

function matching(tokens, open) {
  let depth = 0;
  for (let k = open; k < tokens.length; k++) {
    if (tokens[k].value === "(") depth += 1;
    else if (tokens[k].value === ")" && --depth === 0) return k;
  }
  return tokens.length;
}

/** Whether the tokens from j on start a function: function, async, (args) => or x =>. */
function functionAt(tokens, j) {
  const t = tokens[j];
  if (!t) return false;
  if (t.value === "function" || t.value === "async") return true;
  if (t.value === "(") return tokens[matching(tokens, j) + 1]?.value === "=>";
  return t.type === "Identifier" && tokens[j + 1]?.value === "=>";
}

/** Whether the identifier at i is being defined: function x, x(...) {, x = function, x: (...) =>, and the like. */
function definitionAt(tokens, i) {
  const before = tokens[i - 1]?.value;
  const after = tokens[i + 1]?.value;
  if (before === "function" || (before === "*" && tokens[i - 2]?.value === "function")) return true;
  if (after === "(") return tokens[matching(tokens, i + 1) + 1]?.value === "{";
  return (after === "=" || after === ":") && functionAt(tokens, i + 2);
}

const definitions = new Map();
/** Every function name a script defines, read once. */
function definedNames(text) {
  if (!definitions.has(text)) {
    const { tokens } = lex(text);
    definitions.set(text, new Set(tokens.filter((t, i) => t.type === "Identifier" && definitionAt(tokens, i)).map((t) => t.value)));
  }
  return definitions.get(text);
}

/** Whether a file defines a function of that name (a shell script: name() { or function name). */
export function definesFunction(file, text, name) {
  if (!isScript(file)) {
    return new RegExp(`^[ \\t]*(?:function[ \\t]+)?${escapeRe(name)}[ \\t]*\\(\\)[ \\t]*\\{|^[ \\t]*function[ \\t]+${escapeRe(name)}\\b`, "m").test(text);
  }
  return definedNames(text).has(name);
}

/** (d) The listed handlers that their file does not define. */
export function undefinedHandlers(inventory, read) {
  const out = [];
  for (const o of inventory.owners) {
    for (const h of o.handlers) {
      const text = read(h.file);
      if (text !== null && !definesFunction(h.file, text, h.name)) out.push(`${o.doc} ${o.id}: handler "${h.name}" is not defined in ${h.file}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// (e) files.

/** (e) Every file the inventory names that does not exist: docs, owner files, and the files of keys, events and handlers. */
export function missingFiles(inventory, read) {
  const out = new Set();
  for (const o of inventory.owners) {
    const named = [o.doc, ...o.files, ...[...o.storageKeys, ...o.events, ...o.handlers].map((x) => x.file)];
    for (const f of named) if (read(f) === null) out.add(`${o.doc} ${o.id}: file ${f} does not exist`);
  }
  for (const k of inventory.keysNotOwned) {
    for (const f of k.files) if (read(f) === null) out.add(`keysNotOwned: key "${k.key}": file ${f} does not exist`);
  }
  return [...out];
}

// ---------------------------------------------------------------------------------------------------------------
// (f) headings and diagrams.

/** The lines a heading owns: from it to the next heading of the same or a higher level, outside code fences. */
export function sectionRange(lines, heading) {
  const start = lines.findIndex((l) => l.trimEnd() === heading);
  if (start === -1) return null;
  const level = /^#+/.exec(heading)[0].length;
  let fence = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) fence = !fence;
    else if (!fence && /^#{1,6}\s/.test(lines[i]) && /^#+/.exec(lines[i])[0].length <= level) return { start, end: i };
  }
  return { start, end: lines.length };
}

function idsOnLine(line) {
  const named = /^state\s+"[^"]*"\s+as\s+([^\s{:<]+)/.exec(line);
  if (named) return [named[1]];
  const arrow = /^(\S+?)\s*-->\s*([^\s:]+)/.exec(line);
  return arrow ? [arrow[1], arrow[2]].filter((s) => s !== "[*]") : [];
}

/**
 * The state ids of a stateDiagram: every id declared with `as` or standing beside `-->`, [*] left out, notes
 * skipped. A composite that only opens with `state X {` is a container, not a state of its own.
 */
export function stateIds(body) {
  const ids = new Set();
  let inNote = false;
  for (const raw of body.split("\n")) {
    const line = raw.replace(/%%.*$/, "").trim();
    if (inNote) inNote = !/^end\s+note$/i.test(line);
    else if (/^note\s/i.test(line)) inNote = !line.includes(":");
    else idsOnLine(line).forEach((id) => ids.add(id));
  }
  return [...ids].sort();
}

/** The mermaid blocks of some Markdown, each with its kind, its first line's number and its state ids. */
export function mermaidBlocks(markdown, firstLine = 1) {
  return [...markdown.matchAll(/^```mermaid[ \t]*\n([\s\S]*?)^```/gm)].map((m) => ({
    kind: m[1].trim().split(/\s/)[0],
    line: firstLine + markdown.slice(0, m.index).split("\n").length - 1,
    states: stateIds(m[1])
  }));
}

function diagramDiff(at, d, block) {
  if (!block) return [`${at}: no mermaid block ${d.index} under its heading`];
  if (block.kind !== d.kind) return [`${at}: block ${d.index} is ${block.kind}, the inventory says ${d.kind}`];
  const drawn = new Set(block.states);
  const listed = new Set(d.states);
  return [
    ...d.states.filter((s) => !drawn.has(s)).map((s) => `${at}: state "${s}" of block ${d.index} is in the inventory but not in the diagram`),
    ...block.states.filter((s) => !listed.has(s)).map((s) => `${at}: state "${s}" of block ${d.index} is in the diagram but not in the inventory`)
  ];
}

function ownerDiagramProblems(o, text) {
  const at = `${o.doc} ${o.id}`;
  const lines = text.split("\n");
  const range = sectionRange(lines, o.heading);
  if (!range) return [`${at}: heading "${o.heading}" is not in the doc`];
  const blocks = mermaidBlocks(lines.slice(range.start, range.end).join("\n"));
  const listed = new Set(o.diagrams.map((d) => d.index));
  const unlisted = blocks.map((b, i) => [b, i]).filter(([, i]) => !listed.has(i));
  return [
    ...o.diagrams.flatMap((d) => diagramDiff(at, d, blocks[d.index])),
    ...unlisted.map(([b, i]) => `${at}: mermaid block ${i} (${b.kind}) under "${o.heading}" is not in the inventory`)
  ];
}

/** (f) Headings missing from their doc, and diagrams whose state ids differ from the inventory's. */
export function diagramProblems(inventory, read) {
  return inventory.owners.flatMap((o) => (read(o.doc) === null ? [] : ownerDiagramProblems(o, read(o.doc))));
}

/** (f) Every state diagram of the atlas's documents that lies in no owner's section. */
export function strayDiagrams(inventory, read, docs) {
  const out = [];
  for (const doc of docs) {
    const text = read(doc);
    const lines = text.split("\n");
    const ranges = inventory.owners.filter((o) => o.doc === doc).map((o) => sectionRange(lines, o.heading)).filter(Boolean);
    for (const b of mermaidBlocks(text)) {
      const owned = ranges.some((r) => b.line > r.start && b.line <= r.end);
      if (b.kind.startsWith("stateDiagram") && !owned) out.push(`${doc}: the ${b.kind} at line ${b.line} is in no owner's section of ${INVENTORY}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// (g) the docs against the inventory: what a doc names, its owner lists.

const MACHINE_HEADING = /^### [A-Z]+\d+\. /;

/** (g) Every machine heading ("### <ID>. ") of a doc that no owner of that doc holds. */
export function strayHeadings(inventory, read, docs) {
  const out = [];
  for (const doc of docs) {
    const held = new Set(inventory.owners.filter((o) => o.doc === doc).map((o) => o.heading));
    const lines = read(doc).split("\n").map((l) => l.trimEnd());
    for (const line of lines.filter((l) => MACHINE_HEADING.test(l) && !held.has(l))) out.push(`${doc}: "${line}" is a machine's heading in no owner of ${INVENTORY}`);
  }
  return out;
}

const SUMMARY_ROW = /^\| \[([A-Z]+\d+)\. [^\]]*\]\(#[^)]*\) \| (.*?) \| (.*?) \| .* \|$/;

/** A doc's summary-table rows: the machine's id, its Files cell and its "Where its state lives" cell. */
export function summaryRows(text) {
  return text.split("\n").map((l) => SUMMARY_ROW.exec(l)).filter(Boolean).map((m) => ({ id: m[1], files: m[2], state: m[3] }));
}

/** Whether a file a row names is one of the owner's: a path, a glob over paths, or a bare name ("worker `api.js`"). */
function fileHeld(name, files) {
  if (name.includes("*")) {
    const glob = new RegExp(`^${name.split("*").map(escapeRe).join("[^/]*")}$`);
    return files.some((f) => glob.test(f));
  }
  return files.some((f) => f === name || (!name.includes("/") && f.endsWith(`/${name}`)));
}

/**
 * The key a token of a row's state cell names, or null for one that is not a key (memory, the DOM, an address):
 * a vt_* key (`vt_days_v1.rest` is vt_days_v1, `vt_value_prompt_<id>` the prefix), a D1 table, `table.column`'s
 * column, a row key's prefix (`lic:<id>`, `health:flag:<name>`), or what follows the word IndexedDB.
 */
export function rowKey(token, tables, indexedDB) {
  const bare = token.replace(/<[^>]*>.*$/, "");
  if (bare.startsWith("vt_")) return bare.split(".")[0];
  if (indexedDB || tables.has(bare) || bare.endsWith(":")) return bare;
  const [table, column] = bare.split(".");
  return column && tables.has(table) ? column : null;
}

function rowProblems(o, row, tables) {
  const at = `${o.doc} ${o.id}`;
  const held = new Set(o.storageKeys.map((k) => k.key));
  const files = [...row.files.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((f) => !fileHeld(f, o.files));
  const keys = [...row.state.matchAll(/(IndexedDB )?`([^`]+)`/g)].map((m) => rowKey(m[2], tables, Boolean(m[1]))).filter((k) => k && !held.has(k));
  return [
    ...files.map((f) => `${at}: the summary table names file ${f}, which is not in the owner's files`),
    ...[...new Set(keys)].map((k) => `${at}: the summary table names key "${k}", which is not in the owner's storageKeys`)
  ];
}

/** (g) Summary rows with no owner or a second row, owners with no row, and files and keys a row names that its owner lacks. */
export function tableProblems(inventory, read, tables) {
  const out = [];
  for (const doc of [...new Set(inventory.owners.map((o) => o.doc))]) {
    const rows = summaryRows(read(doc) || "");
    const owners = new Map(inventory.owners.filter((o) => o.doc === doc).map((o) => [o.id, o]));
    for (const row of rows) {
      const o = owners.get(row.id);
      if (!o) out.push(`${doc}: the summary table's row ${row.id} is in no owner of ${INVENTORY}`);
      else out.push(...rowProblems(o, row, tables));
    }
    for (const id of owners.keys()) {
      const n = rows.filter((r) => r.id === id).length;
      if (n !== 1) out.push(`${doc} ${id}: has ${n} rows in the summary table, not one`);
    }
  }
  return out;
}

/** A section's prose: the lines under its heading, fenced blocks (its diagrams) left out. */
function sectionProse(o, text) {
  const lines = text.split("\n");
  const range = sectionRange(lines, o.heading);
  return range ? lines.slice(range.start + 1, range.end).join("\n").replace(/^```[^\n]*\n[\s\S]*?^```/gm, "") : "";
}

function namedHandler(o, token, read) {
  const name = /^([A-Za-z_$][\w$]*)(?:\(.*\))?$/.exec(token)?.[1];
  if (!name || o.handlers.some((h) => h.name === name)) return [];
  const file = o.files.find((f) => isScript(f) && read(f) !== null && definesFunction(f, read(f), name));
  return file ? [`${o.doc} ${o.id}: the section names \`${token}\`, which ${file} defines, and the owner's handlers do not list it`] : [];
}

function namedEvent(o, token, read) {
  if (o.events.some((e) => e.name === token)) return [];
  if (/^(?:GET|POST|PUT|PATCH|DELETE) \/\S+$/.test(token)) return [`${o.doc} ${o.id}: the section names the route ${token}, and the owner's events do not list it`];
  if (!/^[A-Za-z][\w:.-]*$/.test(token)) return [];
  const handles = (f) => read(f) !== null && ["listens", "dispatches"].some((kind) => EVENT_FOUND[kind](codeOf(f, read(f)), token));
  const file = o.files.find(handles);
  return file ? [`${o.doc} ${o.id}: the section names the event \`${token}\`, which ${file} listens to or dispatches, and the owner's events do not list it`] : [];
}

/**
 * (g) What a section names in code format and its own files define or handle, but its owner does not list: a
 * function one of the owner's files defines (a handler), an event one of them listens to or dispatches, a route.
 */
export function unlistedNames(inventory, read) {
  const out = [];
  for (const o of inventory.owners) {
    const prose = sectionProse(o, read(o.doc) || "");
    for (const token of new Set([...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]))) {
      out.push(...namedHandler(o, token, read), ...namedEvent(o, token, read));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// (h) floors: the least each owner lists, so that dropping an entry no doc names takes an edit here too.

/**
 * Per doc, each owner's id and the least number of storage keys, events and handlers it lists. Raise a floor when
 * entries are added (the test says which owners are above theirs). Lower one only in the commit that takes the
 * key, event or handler out of the code and the doc; a renamed one is renamed in the inventory, not dropped.
 */
export const FLOORS = `
accounts-and-sync: A1 5 4 12, A2 3 3 5, A3 2 3 7, A4 3 1 0, A5 1 4 3, A6 0 1 0, A7 5 5 6, A8 3 1 1, A9 1 4 0, A10 1 0 1, S1 3 4 5, S2 4 0 2, S3 1 2 2, S4 2 2 4, S5 1 2 2, S6 3 0 4, S7 2 2 7, S8 4 0 1, S9 2 3 0, S10 2 2 2, S11 1 1 6, S12 1 1 5
billing-and-payments: B1 4 6 5, B2 2 1 6, B3 1 0 2, B4 5 6 1, B5 3 0 2, B6 0 4 5, B7 1 3 2, P1 4 3 1, P2 5 0 0, P3 2 5 3, P4 1 0 0, P5 8 2 1, P6 4 6 0, P7 2 1 1, P8 5 1 0, P9 10 1 0
practice-and-modes: M1 0 0 3, M2 0 0 7, M3 0 1 3, M4 0 3 4, M5 0 0 3, M6 2 2 0, M7 0 0 3, M8 0 5 5, M9 0 1 1, M10 0 0 1, M11 0 0 3, M12 0 1 2, P1 1 5 4, P2 0 2 5, P3 1 1 1, P4 0 4 1, P5 1 3 9, P6 2 3 3, P7 0 0 5, P8 2 4 1, P9 0 3 2, P10 0 5 4, P11 0 6 3, P12 0 2 0, P13 0 0 3, P14 4 7 32, P15 1 2 4
routines-and-path: P1 2 0 5, P2 1 1 4, P3 2 1 3, P4 1 0 3, P5 2 2 8, P6 3 2 2, P7 0 1 3, P8 4 5 6, P9 2 6 4, P10 0 0 3, R1 1 2 6, R2 4 1 6, R3 2 0 18, R4 2 0 2, R5 4 3 2, R6 2 0 2, R7 1 3 7, R8 6 1 2, R9 0 6 2, R10 9 16 35
shell: SH1 11 4 4, SH2 3 1 7, SH3 1 9 6, SH4 0 3 1, SH5 0 2 8, SH6 3 2 8, SH7 0 1 5, SH8 1 1 2, SH9 1 6 4, SH10 5 2 3, SH11 3 4 7, SH12 1 0 5, SH13 2 0 2, SH14 3 1 5, SH15 3 3 7
worker-and-admin: AD1 2 8 14, AD2 10 6 24, AD3 2 5 13, AD4 3 4 12, AD5 8 2 10, AD6 3 6 9, AD7 3 0 5, AD8 1 7 7, WA1 4 2 9, WA2 3 4 11, WA3 3 3 10, WA4 4 2 9, WA5 7 0 7, WA6 6 4 16, WA7 2 4 9, WA8 2 4 9, WA9 3 0 4, WA10 4 1 9, WA11 13 2 8
`;

const stem = (doc) => path.basename(doc, ".md");

/** FLOORS as a map from "doc-stem ID" to [keys, events, handlers]. */
export function parseFloors(text) {
  const floors = new Map();
  for (const line of text.trim().split("\n")) {
    const [doc, list] = line.split(": ");
    for (const entry of list.split(", ")) {
      const [id, ...counts] = entry.split(" ");
      floors.set(`${doc} ${id}`, counts.map(Number));
    }
  }
  return floors;
}

const COUNTED = [["storageKeys", "storage keys"], ["events", "events"], ["handlers", "handlers"]];

/** (h) Owners below their floor or with none, and floors that name no owner. */
export function floorProblems(inventory, floors) {
  const out = [];
  for (const o of inventory.owners) {
    const floor = floors.get(`${stem(o.doc)} ${o.id}`);
    if (!floor) out.push(`${o.doc} ${o.id}: has no floor in FLOORS`);
    COUNTED.forEach(([field, what], i) => {
      if (floor && o[field].length < floor[i]) out.push(`${o.doc} ${o.id}: lists ${o[field].length} ${what}, fewer than its floor of ${floor[i]}; put the entry back (renamed, if it was renamed), or lower the floor in the commit that takes it out of the code and the doc`);
    });
  }
  const owned = new Set(inventory.owners.map((o) => `${stem(o.doc)} ${o.id}`));
  for (const key of floors.keys()) if (!owned.has(key)) out.push(`FLOORS: ${key} is no owner of ${INVENTORY}`);
  return out;
}

/** The owners that list more than their floor: entries added since, which a raised floor would protect too. */
export function aboveFloors(inventory, floors) {
  return inventory.owners.filter((o) => COUNTED.some(([field], i) => o[field].length > (floors.get(`${stem(o.doc)} ${o.id}`)?.[i] ?? Infinity))).map((o) => `${stem(o.doc)} ${o.id}`);
}

// ---------------------------------------------------------------------------------------------------------------
// The inventory's own shape: hand-edited, so its order and vocabulary are checked too.

export function compareOwners(a, b) {
  return a.doc.localeCompare(b.doc) || a.id.localeCompare(b.id, "en", { numeric: true });
}

function keyShape(at, k, tables) {
  if (!AREAS.includes(k.area)) return [`${at}: key "${k.key}" has an unknown area "${k.area}"`];
  if (k.area === "d1" && !tables.has(k.key)) return [`${at}: key "${k.key}" (d1) is no table ${SCHEMA} creates; a key, value or column kept in a table's rows is d1Row`];
  if (k.area === "d1Row" && tables.has(k.key)) return [`${at}: key "${k.key}" (d1Row) is a table ${SCHEMA} creates; give it area d1`];
  return [];
}

function ownerShape(o, prev, held, tables) {
  const at = `${o.doc} ${o.id}`;
  const out = [];
  if (prev && compareOwners(prev, o) >= 0) out.push(`${at}: out of order or listed twice (owners are sorted by doc, then id)`);
  if (!o.heading?.startsWith(`### ${o.id}. `)) out.push(`${at}: heading "${o.heading}" does not name ${o.id}`);
  for (const k of o.storageKeys) {
    out.push(...keyShape(at, k, tables));
    held.add(k.key);
  }
  for (const e of o.events) if (!KINDS.includes(e.kind)) out.push(`${at}: event "${e.name}" has an unknown kind "${e.kind}"`);
  return out;
}

/** The inventory's version, order, vocabulary, d1 areas, and keysNotOwned entries that an owner holds or that give no reason. */
export function shapeProblems(inventory, tables) {
  const held = new Set();
  const out = inventory.version === 1 ? [] : [`version is ${inventory.version}; this test reads version 1`];
  inventory.owners.forEach((o, i) => out.push(...ownerShape(o, inventory.owners[i - 1], held, tables)));
  for (const k of inventory.keysNotOwned) {
    if (held.has(k.key)) out.push(`keysNotOwned: key "${k.key}" is held by an owner`);
    if (!k.reason || !k.files?.length) out.push(`keysNotOwned: key "${k.key}" needs its files and a reason`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The repository.

const read = repoReader();
const inventory = JSON.parse(read(INVENTORY));
const CLIENT = clientFiles();
const DOCS = atlasDocs();
const PARTS = DOCS.filter((d) => d.startsWith("docs/state-machines/"));
const TABLES = schemaTables(read);
const SYNC_DOC = "docs/state-machines/accounts-and-sync.md";
const PATH_DOC = "docs/state-machines/routines-and-path.md";

/** A copy of the inventory with one owner changed. */
function editOwner(inv, doc, id, change) {
  return { ...inv, owners: inv.owners.map((o) => (o.doc === doc && o.id === id ? change(structuredClone(o)) : o)) };
}
/** A file's text with one exact snippet replaced; the snippet must occur exactly once, so the control alters what it says. */
function alter(file, from, to) {
  const text = read(file);
  assert.equal(text.split(from).length, 2, `control: "${from}" occurs exactly once in ${file}`);
  return { [file]: text.replace(from, to) };
}
/** An inventory of one owner with the given lists, for a control that asks one question of a made-up file. */
const oneOwner = (lists) => ({ owners: [{ doc: "d.md", id: "X1", heading: "### X1. Made up", files: [], storageKeys: [], events: [], handlers: [], ...lists }], keysNotOwned: [] });

test("the inventory is read: owners from every atlas document, sorted, each with a heading of its own id", () => {
  assert.ok(inventory.owners.length > 100, `control: the owners are read (${inventory.owners.length})`);
  assert.ok(TABLES.has("progress") && TABLES.has("ledger_tx"), `control: the schema's tables are read (${[...TABLES].join(", ")})`);
  assert.deepEqual([...new Set(inventory.owners.map((o) => o.doc))], PARTS.filter((d) => !d.endsWith("research.md")));
  assert.deepEqual(shapeProblems(inventory, TABLES), []);
});

test("control: the shape check reports an owner out of order, an unknown area, a d1 key that is no table, a d1Row key that is one, and a key both owned and not owned", () => {
  const [a, b] = inventory.owners;
  const swapped = { ...inventory, owners: [b, a, ...inventory.owners.slice(2)] };
  assert.deepEqual(shapeProblems(swapped, TABLES), [`${a.doc} ${a.id}: out of order or listed twice (owners are sorted by doc, then id)`]);
  const odd = editOwner(inventory, SYNC_DOC, "S4", (o) => ((o.storageKeys[0].area = "cookie"), o));
  assert.deepEqual(shapeProblems(odd, TABLES), [`${SYNC_DOC} S4: key "vt_sync_owner_v1" has an unknown area "cookie"`]);
  const billing = "docs/state-machines/billing-and-payments.md";
  const misfiled = editOwner(inventory, billing, "P2", (o) => ((o.storageKeys.find((k) => k.key === "ledger_tx").area = "d1Row"), o));
  assert.deepEqual(shapeProblems(misfiled, TABLES), [`${billing} P2: key "ledger_tx" (d1Row) is a table ${SCHEMA} creates; give it area d1`]);
  const row = editOwner(inventory, billing, "P1", (o) => ((o.storageKeys.find((k) => k.key === "event:").area = "d1"), o));
  assert.deepEqual(shapeProblems(row, TABLES), [`${billing} P1: key "event:" (d1) is no table ${SCHEMA} creates; a key, value or column kept in a table's rows is d1Row`]);
  const both = { ...inventory, keysNotOwned: [...inventory.keysNotOwned, { key: "vt_sync_owner_v1", area: "localStorage", files: ["js/sync.js"], reason: "x" }] };
  assert.deepEqual(shapeProblems(both, TABLES), ['keysNotOwned: key "vt_sync_owner_v1" is held by an owner']);
});

test("(a) every vt_* key the client code uses, written out, built from a prefix or matched by a pattern, is in an owner or in keysNotOwned", () => {
  assert.deepEqual(unlistedKeys(inventory, read, CLIENT), []);
  // After the check, so that a key renamed in code is reported as unlisted rather than as a reader that read nothing.
  const used = CLIENT.flatMap((f) => keysIn(f, read(f)));
  assert.ok(used.filter((k) => k.form === "literal").length > 50, "control: the literal keys are read");
  assert.ok(used.some((k) => k.key === "vt_prof_" && k.form === "prefix"), "control: a template's prefix is read (js/storage.js scopedKey)");
  assert.ok(used.some((k) => k.key === "vt_days_v1" && k.form === "pattern"), "control: a key matched by js/boot-head.js's pattern is read");
});

test("control (a): a key renamed in code alone, a new prefix, a pattern that cannot be expanded and a key dropped from the inventory are each reported; a key in a comment is not a key", () => {
  const renamed = withFiles(read, alter("js/account.js", '"vt_account_session_v1"', '"vt_account_session_v2"'));
  assert.deepEqual(unlistedKeys(inventory, renamed, ["js/account.js"]), [
    `js/account.js: key "vt_account_session_v2" is in no owner of ${INVENTORY} and not in keysNotOwned`
  ]);
  const made = withFiles(read, {
    "js/x.js": 'const a = "vt_draft_" + id; const b = `vt_note_${id}`; // vt_ghost_v1\nconst c = /^vt_(?:[a-z]+)_v1$/; const d = "vt_lang";',
    "x.html": "<script>localStorage.getItem('vt_page_v1')</script>"
  });
  assert.deepEqual(unlistedKeys(inventory, made, ["js/x.js", "x.html"]), [
    `js/x.js: key prefix "vt_draft_" (a key is built from it) is in no owner of ${INVENTORY} and not in keysNotOwned`,
    `js/x.js: key prefix "vt_note_" (a key is built from it) is in no owner of ${INVENTORY} and not in keysNotOwned`,
    "js/x.js: /^vt_(?:[a-z]+)_v1$/ builds vt_* keys this test cannot expand; write the alternatives as (?:a|b) groups",
    `x.html: key "vt_page_v1" is in no owner of ${INVENTORY} and not in keysNotOwned`
  ]);
  const dropped = { ...inventory, owners: inventory.owners.map((o) => ({ ...o, storageKeys: o.storageKeys.filter((k) => k.key !== "vt_sync_aside_v1") })) };
  assert.deepEqual(unlistedKeys(dropped, read, ["js/sync.js"]), [`js/sync.js: key "vt_sync_aside_v1" is in no owner of ${INVENTORY} and not in keysNotOwned`]);
  const narrowed = withFiles(read, alter("js/boot-head.js", "vt_(?:days|progress)_v1$", "vt_(?:days|progres)_v1$"));
  assert.deepEqual(unlistedKeys(inventory, narrowed, ["js/boot-head.js"]), [
    `js/boot-head.js: key "vt_progres_v1" (matched by /(?:^|_)vt_(?:days|progres)_v1$/) is in no owner of ${INVENTORY} and not in keysNotOwned`
  ]);
});

test("the key reader: a key, a prefix by + or ${, a pattern expanded group by group, and a pattern left open", () => {
  assert.deepEqual(keysInLiteral("vt_lang", true), [{ key: "vt_lang", form: "prefix" }]);
  assert.deepEqual(keysInLiteral("vt_lang", false), [{ key: "vt_lang", form: "literal" }]);
  assert.deepEqual(expandAlternation("vt_(?:a|b)_(?:x|y)"), ["vt_a_x", "vt_a_y", "vt_b_x", "vt_b_y"]);
  assert.equal(expandAlternation("vt_(?:[a-z]+)"), null);
  assert.deepEqual(keysInPattern("^vt_prof_\\d+_"), [{ key: "vt_prof_", form: "prefix", pattern: "^vt_prof_\\d+_" }]);
  assert.deepEqual(keysInPattern("^vt_lang$").map((k) => k.form), ["pattern"]);
});

test("(b) every key the inventory lists occurs, outside comments, in the file it names, in its area's form", () => {
  assert.deepEqual(absentKeys(inventory, read), []);
});

// [area, key, code that has it, the same code where the name survives only in a form that is not that key]
const KEY_CASES = [
  ["d1", "progress", 'db.prepare("SELECT doc FROM progress WHERE id = ?1"); const url = "/v1/me/progress"; body.progress = 1;', 'db.prepare("SELECT doc FROM progress_rows WHERE id = ?1"); const url = "/v1/me/progress"; body.progress = 1;'],
  ["d1", "checkout_refs", 'return [["checkout_refs", "created_at < ?1", at]];', 'const scope = "checkout_refs"; // DELETE FROM checkout_refs'],
  ["d1", "events", 'await db.prepare("DELETE FROM events WHERE cid = ?1").run();', 'throw new Error("could not delete from events"); const scope = "events";'],
  ["d1Row", "evday", 'peekRateLimit(db, "evday", cap);', '// peekRateLimit(db, "evday", cap)\npeekRateLimit(db, evday, cap);'],
  ["kv", "ENTITLEMENTS", "await env.ENTITLEMENTS.get(key);", "const ENTITLEMENTS = null;"],
  ["kv", "health:flag:", "await kv.put(`health:flag:${name}`, at);", "await kv.put(`health:${name}`, at); // health:flag:"],
  ["memory", "timer", "let timer = null; clearTimeout(timer);", "let retryTimer = null; const o = { timer: retryTimer }; clearTimeout(o.timer);"],
  ["memory", "state.seq", "const state = { days: 28, seq: 0 }; state.seq += 1;", "const state = { days: 28 }; const seq = 1;"],
  ["indexedDB", "asideFor", "rec.asideFor = owner;", "const asideFor = owner;"],
  ["localStorage", "vt_days_v1", 'localStorage.getItem("vt_days_v1");', "localStorage.getItem(vt_days_v1);"]
];

test("control (b): each area's key is found in code that has it and reported where only its word is left; a key renamed in code and one left only in a comment are reported", () => {
  for (const [area, key, has, lacks] of KEY_CASES) {
    const one = oneOwner({ storageKeys: [{ key, area, file: "workers/x.js" }] });
    assert.deepEqual(absentKeys(one, withFiles(read, { "workers/x.js": has })), [], `${area} ${key} is found in: ${has}`);
    assert.deepEqual(absentKeys(one, withFiles(read, { "workers/x.js": lacks })), [`d.md X1: key "${key}" (${area}) does not occur in workers/x.js as ${KEY_AS[area]}`], `${area} ${key} is missed in: ${lacks}`);
  }
  const key = 'const LS_ASIDE = "vt_sync_aside_v1";';
  const expected = [`${SYNC_DOC} S6: key "vt_sync_aside_v1" (localStorage) does not occur in js/sync.js as a key`];
  assert.deepEqual(absentKeys(inventory, withFiles(read, alter("js/sync.js", key, 'const LS_ASIDE = "vt_sync_aside_v2";'))), expected);
  assert.deepEqual(absentKeys(inventory, withFiles(read, alter("js/sync.js", key, 'const LS_ASIDE = null; // "vt_sync_aside_v1"'))), expected);
});

test("control (b): the D1 progress table renamed in progress.js's SQL alone is reported for every owner that names it there, though the word progress is still all over the file", () => {
  const file = "workers/entitlements/src/progress.js";
  const renamed = read(file).replace(/\b(FROM|INTO|UPDATE) progress\b/g, "$1 progress_rows");
  assert.notEqual(renamed, read(file), "control: the SQL is altered");
  assert.ok(wordIn(codeOf(file, renamed), "progress"), "control: progress is still a word in the code, as doc.progress, so a word search would pass");
  const owners = [[SYNC_DOC, "S9"], ...["P1", "P3", "P6", "R2", "R3", "R4", "R8"].map((id) => [PATH_DOC, id]), ["docs/state-machines/worker-and-admin.md", "WA4"]];
  assert.deepEqual(absentKeys(inventory, withFiles(read, { [file]: renamed })), owners.map(([doc, id]) => `${doc} ${id}: key "progress" (d1) does not occur in ${file} as a table in its SQL`));
});

test("(c) every event the inventory lists is listened to, dispatched, subscribed to, sent, routed or requested in its file", () => {
  assert.deepEqual(missingEvents(inventory, read), []);
});

test("(c) the worker's router serves every route the inventory lists, the client's and its own, with that method", async () => {
  const routes = new Set(inventory.owners.flatMap((o) => o.events.filter((e) => e.kind === "route").map((e) => e.name)));
  assert.ok(routes.size > 30, `control: the routes are read (${routes.size})`);
  assert.deepEqual(await withoutNetwork(() => unservedRoutes(inventory, workerAnswer)), []);
});

// [kind, name, file, code that has it, the same code without it]
const EVENT_CASES = [
  ["listens", "pageshow", "js/x.js", 'window.addEventListener("pageshow", f);', 'window.addEventListener("pagehide", f);'],
  ["listens", "online", "js/x.js", 'global.addEventListener?.("online", f);', '// global.addEventListener?.("online", f);'],
  ["listens", "ended", "js/x.js", "track.onended = () => stop();", "if (track.onended == null) stop();"],
  ["listens", "scroll", "js/x.js", '["keydown", "scroll"].forEach((type) => {\n  global.addEventListener(type, onInput, { passive: true });\n});', '["keydown", "scroll"].forEach((type) => {\n  global.removeEventListener(type, onInput);\n});'],
  ["dispatches", "vt:practice-recorded", "js/x.js", 'dispatchEvent(new CustomEvent("vt:practice-recorded", { detail }));', 'dispatchEvent(new CustomEvent("vt:practice-saved", { detail }));'],
  ["dispatches", "vt-sync", "js/x.js", 'const ch = new BroadcastChannel("vt-sync");', 'const ch = new BroadcastChannel("vt-sync-2");'],
  ["callback", "VTSync.onDataChange", "js/x.js", "window.VTSync?.onDataChange?.(draw);", "window.VTSync?.onChange?.(draw);"],
  ["beacon", "path_hide", "js/x.js", 'track("path_hide", { off });', 'track("path_shown", { off });'],
  ["observer", "MutationObserver", "js/x.js", "new MutationObserver(() => draw()).observe(el, o);", "new ResizeObserver(() => draw()).observe(el);"],
  ["trigger", "scheduled", "workers/x.js", "export default { async scheduled(event, env) { await sweep(env); } };", "export default { async fetch(event, env) { await sweep(env); } };"],
  ["trigger", "schedule", "x.yml", "on:\n  push:\n  schedule:\n    - cron: '0 6 * * *'\njobs:\n  a:\n", "on:\n  push:\njobs:\n  schedule:\n"],
  ["route", "PUT /v1/me/progress", "js/x.js", 'request("PUT", "/v1/me/progress", body);', 'request("PUT", "/v1/me/progress/all", body);'],
  ["route", "GET /v1/geo", "js/x.js", "fetch(`${base}/v1/geo`, { method: \"GET\" });", "fetch(`${base}/v1/geo`, { method: \"POST\" });"],
  ["route", "POST /v1/me/trial", "workers/x.js", '["/v1/me/trial", accountRoute("POST", { POST: start })],', '["/v1/me/trials", accountRoute("POST", { POST: start })],']
];

test("control (c): each kind of event is found in code that has it and reported in the same code without it", () => {
  for (const [kind, name, file, has, lacks] of EVENT_CASES) {
    const one = oneOwner({ events: [{ name, kind, file }] });
    assert.deepEqual(missingEvents(one, withFiles(read, { [file]: has })), [], `${kind} ${name} is found in: ${has}`);
    assert.deepEqual(missingEvents(one, withFiles(read, { [file]: lacks })), [`d.md X1: event "${name}" is not ${VERB[kind]} in ${file}`], `${kind} ${name} is missed in: ${lacks}`);
  }
  const gone = withFiles(read, alter("js/sync.js", 'addEventListener?.("online"', 'addEventListener?.("offline"'));
  assert.deepEqual(missingEvents(inventory, gone), [`${SYNC_DOC} S1: event "online" is not listened to in js/sync.js`]);
});

test("control (c): a route whose neighbour takes the method is reported, and so is a path no router knows, in a worker held in memory and in the real one", async () => {
  const one = oneOwner({ events: [{ name: "POST /v1/me/trial", kind: "route", file: "workers/x.js" }] });
  const neighbours = fakeRouter({ "/v1/me/trial": ["GET"], "/v1/me/redeem": ["POST"] });
  assert.deepEqual(await unservedRoutes(one, neighbours), ['d.md X1: the worker refuses POST /v1/me/trial with 405 method_not_allowed; workers/x.js names "POST /v1/me/trial"']);
  assert.deepEqual(await unservedRoutes(one, fakeRouter({ "/v1/me/trial": ["POST"] })), [], "control: the route served with its method passes");
  assert.deepEqual(await unservedRoutes(one, fakeRouter({ "/v1/me/trials": ["POST"] })), [`d.md X1: the worker does not route /v1/me/trial (a ${PROBE_METHOD} is answered 404 not_found, not 405); workers/x.js names "POST /v1/me/trial"`]);
  const wrong = oneOwner({ events: ["GET /v1/me/trial", "POST /v1/me/trials", "GET /v1/reports"].map((name) => ({ name, kind: "route", file: "workers/x.js" })) });
  assert.deepEqual(await withoutNetwork(() => unservedRoutes(wrong, workerAnswer)), [
    'd.md X1: the worker refuses GET /v1/me/trial with 405 method_not_allowed; workers/x.js names "GET /v1/me/trial"',
    `d.md X1: the worker does not route /v1/me/trials (a ${PROBE_METHOD} is answered 404 not_found, not 405); workers/x.js names "POST /v1/me/trials"`,
    'd.md X1: the worker refuses GET /v1/reports with 405 method_not_allowed; workers/x.js names "GET /v1/reports"'
  ]);
});

test("(d) every handler the inventory lists is defined in its file", () => {
  assert.deepEqual(undefinedHandlers(inventory, read), []);
});

test("control (d): a definition in each form is found, a call, an object and a comment are not, and a handler renamed in code is reported", () => {
  const defined = ["function go() {}", "async function go() {}", "const go = (a) => a;", "const go = async () => 1;", "let go = x => x;", "obj.go = function () {};", "const o = { go(a) { return a; } };", "const o = { go: () => 1 };", "class K { async go() {} }", "const o = { get go() { return 1; } };"];
  const notDefined = ["go();", "const go = { a: 1 };", "// function go() {}", "const o = { go: other };", "if (go(x)) run();"];
  for (const text of defined) assert.equal(definesFunction("js/x.js", text, "go"), true, text);
  for (const text of notDefined) assert.equal(definesFunction("js/x.js", text, "go"), false, text);
  assert.equal(definesFunction("x.sh", "health() {\n  curl x\n}\n", "health"), true);
  assert.equal(definesFunction("x.sh", "# health() {\nhealth\n", "health"), false);
  const renamed = withFiles(read, alter("js/sync.js", "function restoreAside(", "function restoreAsides("));
  assert.deepEqual(undefinedHandlers(inventory, renamed), [`${SYNC_DOC} S6: handler "restoreAside" is not defined in js/sync.js`]);
});

test("(e) every file the inventory names exists", () => {
  assert.deepEqual(missingFiles(inventory, read), []);
});

test("control (e): a file renamed in the inventory, and a page that does not exist, are reported", () => {
  const doc = "docs/state-machines/practice-and-modes.md";
  const moved = editOwner(inventory, doc, "P12", (o) => ((o.files = ["js/wakelock.js"]), o));
  assert.deepEqual(missingFiles(moved, read), [`${doc} P12: file js/wakelock.js does not exist`]);
  const page = editOwner(inventory, SYNC_DOC, "A9", (o) => ((o.files = [...o.files, "admin2.html"]), o));
  assert.deepEqual(missingFiles(page, read), [`${SYNC_DOC} A9: file admin2.html does not exist`]);
});

test("(f) every owner's heading is in its doc, its diagrams draw the inventory's states, and no state diagram is left without an owner", () => {
  const blocks = DOCS.flatMap((d) => mermaidBlocks(read(d)).filter((b) => b.kind.startsWith("stateDiagram")));
  assert.equal(blocks.length, inventory.owners.reduce((n, o) => n + o.diagrams.length, 0), "every state diagram is listed once");
  assert.deepEqual(diagramProblems(inventory, read), []);
  assert.deepEqual(strayDiagrams(inventory, read, DOCS), []);
});

test("control (f): a state renamed in a mermaid block, a heading renamed, a block added and a section added are each reported", () => {
  const dead = 'state "SignedIn, dead on the server" as Dead';
  const renamed = withFiles(read, alter(SYNC_DOC, dead, 'state "SignedIn, dead on the server" as Gone'));
  assert.deepEqual(diagramProblems(inventory, renamed), [`${SYNC_DOC} A1: state "Gone" of block 0 is in the diagram but not in the inventory`]);
  const everywhere = withFiles(read, { [SYNC_DOC]: read(SYNC_DOC).replace(dead, 'state "SignedIn, dead on the server" as Gone').replaceAll("Dead --> ", "Gone --> ").replaceAll("--> Dead", "--> Gone") });
  assert.deepEqual(diagramProblems(inventory, everywhere), [
    `${SYNC_DOC} A1: state "Dead" of block 0 is in the inventory but not in the diagram`,
    `${SYNC_DOC} A1: state "Gone" of block 0 is in the diagram but not in the inventory`
  ]);
  const heading = withFiles(read, alter(SYNC_DOC, "### S6. Put-aside store\n", "### S6. Put-aside records\n"));
  assert.deepEqual(diagramProblems(inventory, heading), [`${SYNC_DOC} S6: heading "### S6. Put-aside store" is not in the doc`]);
  const extra = "```mermaid\nstateDiagram-v2\n  [*] --> Waiting\n```\n";
  const added = withFiles(read, alter(SYNC_DOC, "### S6. Put-aside store\n", `### S6. Put-aside store\n\n${extra}`));
  assert.deepEqual(diagramProblems(inventory, added), [
    ...["Empty", "HasEntry", "Restored"].map((s) => `${SYNC_DOC} S6: state "${s}" of block 0 is in the inventory but not in the diagram`),
    `${SYNC_DOC} S6: state "Waiting" of block 0 is in the diagram but not in the inventory`,
    `${SYNC_DOC} S6: mermaid block 1 (stateDiagram-v2) under "### S6. Put-aside store" is not in the inventory`
  ]);
  const text = read(SYNC_DOC);
  const section = withFiles(read, { [SYNC_DOC]: text.replace("## Issues found\n", `### S13. Outbox\n\n${extra}\n## Issues found\n`) });
  const line = text.slice(0, text.indexOf("## Issues found\n")).split("\n").length + 2;
  assert.deepEqual(strayDiagrams(inventory, section, [SYNC_DOC]), [`${SYNC_DOC}: the stateDiagram-v2 at line ${line} is in no owner's section of ${INVENTORY}`]);
});

test("the state reader: ids after as or beside -->, [*] and notes left out, a composite only when a transition names it", () => {
  const body = [
    "stateDiagram-v2",
    '  state "Signed in" as In',
    "  state Box {",
    "    [*] --> A",
    "    A --> B : go %% a comment --> Z",
    "  }",
    "  note right of B",
    "    C --> D inside a note",
    "  end note",
    "  note left of A : E --> F",
    "  In-->Box",
    "  state pick <<choice>>",
    "  B --> pick"
  ].join("\n");
  assert.deepEqual(stateIds(body), ["A", "B", "Box", "In", "pick"]);
  assert.deepEqual(sectionRange(["# T", "## A", "x", "### B", "y", "## C"], "## A"), { start: 1, end: 5 });
  assert.deepEqual(sectionRange(["## A", "```", "## not a heading", "```", "## B"], "## A"), { start: 0, end: 4 });
});

test("(g) every machine heading is an owner's, every summary row is an owner's and names only that owner's files and keys, and every handler and event a section names is listed", () => {
  const rows = PARTS.flatMap((d) => summaryRows(read(d)));
  assert.equal(rows.length, inventory.owners.length, `control: one summary row is read for each owner (${rows.length})`);
  assert.ok(rows.some((r) => r.id === "R3" && r.state.includes("`vt_days_v1.rest`")), "control: a row's state cell is read");
  assert.deepEqual(strayHeadings(inventory, read, PARTS), []);
  assert.deepEqual(tableProblems(inventory, read, TABLES), []);
  assert.deepEqual(unlistedNames(inventory, read), []);
});

test("control (g): a prose-only section, a file and a key dropped from an owner its row names, a row with no owner, and a handler and an event dropped while the section names them are each reported", () => {
  const section = withFiles(read, alter(SYNC_DOC, "## Issues found\n", "### S13. Outbox\n\nIt keeps `vt_outbox_v1` and flushes it with `flushOutbox()`.\n\n## Issues found\n"));
  assert.deepEqual(strayHeadings(inventory, section, PARTS), [`${SYNC_DOC}: "### S13. Outbox" is a machine's heading in no owner of ${INVENTORY}`]);
  const noAdmin = editOwner(inventory, SYNC_DOC, "A1", (o) => ((o.files = o.files.filter((f) => f !== "js/admin.js")), o));
  assert.deepEqual(tableProblems(noAdmin, read, TABLES), [`${SYNC_DOC} A1: the summary table names file js/admin.js, which is not in the owner's files`]);
  const noDays = editOwner(inventory, PATH_DOC, "R3", (o) => ((o.storageKeys = o.storageKeys.filter((k) => k.key !== "vt_days_v1")), o));
  assert.deepEqual(tableProblems(noDays, read, TABLES), [`${PATH_DOC} R3: the summary table names key "vt_days_v1", which is not in the owner's storageKeys`]);
  const row = "| [S13. Outbox](#s13-outbox) | `js/outbox.js` | `vt_outbox_v1` | What is still to send |\n";
  const added = withFiles(read, alter(SYNC_DOC, "\n## Account machines\n", `${row}\n## Account machines\n`));
  assert.deepEqual(tableProblems(inventory, added, TABLES), [`${SYNC_DOC}: the summary table's row S13 is in no owner of ${INVENTORY}`]);
  const twice = withFiles(read, { [SYNC_DOC]: read(SYNC_DOC).replace(/^(\| \[S6\..*\n)/m, "$1$1") });
  assert.deepEqual(tableProblems(inventory, twice, TABLES), [`${SYNC_DOC} S6: has 2 rows in the summary table, not one`]);
  const noFollow = editOwner(inventory, SYNC_DOC, "A1", (o) => ((o.handlers = o.handlers.filter((h) => h.name !== "followStoredSession")), o));
  assert.deepEqual(unlistedNames(noFollow, read), [`${SYNC_DOC} A1: the section names \`followStoredSession\`, which js/account.js defines, and the owner's handlers do not list it`]);
  const noStorage = editOwner(inventory, SYNC_DOC, "A1", (o) => ((o.events = o.events.filter((e) => e.name !== "storage")), o));
  assert.deepEqual(unlistedNames(noStorage, read), [`${SYNC_DOC} A1: the section names the event \`storage\`, which js/account.js listens to or dispatches, and the owner's events do not list it`]);
  const noMethods = editOwner(inventory, SYNC_DOC, "A4", (o) => ((o.events = o.events.filter((e) => e.name !== "GET /v1/auth/methods")), o));
  assert.deepEqual(unlistedNames(noMethods, read), [`${SYNC_DOC} A4: the section names the route GET /v1/auth/methods, and the owner's events do not list it`]);
  const reasonWord = oneOwner({ doc: "d.md", heading: "### X1. Sync", files: ["js/sync.js"] });
  const prose = withFiles(read, { "d.md": "### X1. Sync\n\n`too_large`, `refused` and `signed_out` arm no retry.\n" });
  assert.deepEqual(unlistedNames(reasonWord, prose), [], "control: a word js/sync.js does not define as a function (a reason string) is not a handler");
  const called = withFiles(read, { "d.md": "### X1. Sync\n\n`syncNow()` runs a cycle at once.\n" });
  assert.deepEqual(unlistedNames(reasonWord, called), ["d.md X1: the section names `syncNow()`, which js/sync.js defines, and the owner's handlers do not list it"]);
});

test("(h) no owner lists fewer storage keys, events or handlers than its floor", (t) => {
  const floors = parseFloors(FLOORS);
  assert.equal(floors.size, inventory.owners.length, `control: a floor is read for each owner (${floors.size})`);
  assert.deepEqual(floorProblems(inventory, floors), []);
  const above = aboveFloors(inventory, floors);
  if (above.length) t.diagnostic(`above their floor, so their newest entries are unprotected until FLOORS is raised: ${above.join(", ")}`);
});

test("control (h): an event dropped from an owner whose doc does not name it, an owner with no floor and a floor with no owner are each reported", () => {
  const floors = parseFloors(FLOORS);
  const noPageshow = editOwner(inventory, SYNC_DOC, "A1", (o) => ((o.events = o.events.filter((e) => e.name !== "pageshow")), o));
  assert.deepEqual(unlistedNames(noPageshow, read), [], "control: A1's prose does not name pageshow, so only the floor can see it go");
  const a1 = inventory.owners.find((o) => o.doc === SYNC_DOC && o.id === "A1");
  assert.deepEqual(floorProblems(noPageshow, floors), [`${SYNC_DOC} A1: lists ${a1.events.length - 1} events, fewer than its floor of ${a1.events.length}; put the entry back (renamed, if it was renamed), or lower the floor in the commit that takes it out of the code and the doc`]);
  const lost = new Map([...floors].filter(([key]) => key !== "accounts-and-sync S6"));
  lost.set("accounts-and-sync S13", [1, 0, 0]);
  assert.deepEqual(floorProblems(inventory, lost), [`${SYNC_DOC} S6: has no floor in FLOORS`, `FLOORS: accounts-and-sync S13 is no owner of ${INVENTORY}`]);
  assert.deepEqual(aboveFloors(editOwner(inventory, SYNC_DOC, "S6", (o) => ((o.handlers = [...o.handlers, { name: "x", file: "js/sync.js" }]), o)), floors), ["accounts-and-sync S6"]);
});
