// QA-98. The state-machine atlas (docs/64-STATE-MACHINES-BY-SUBSYSTEM.md and docs/state-machines/*.md) is prose,
// and prose drifts from the code without anyone noticing: the readers who built its inventory found keys filed
// under files that never touch them, a handler that is an object, a D1 table cited in a file that does not name
// it, and line numbers off by hundreds. docs/state-machines/inventory.json is the atlas as data: for every state
// owner (a "### <ID>." section with its diagram) the files it lives in, its storage keys, the events it listens
// to or sends, the handlers it names and the state ids of its diagram. This test holds the inventory to both sides:
//   (a) every vt_* key the client code uses (js/**/*.js and the root *.html pages), whether a literal, a prefix a
//       key is built from ("vt_x_" + id, `vt_x_${id}`) or a key a regular expression matches, is held by an owner
//       or listed in keysNotOwned with a reason; a pattern it cannot expand is reported, never skipped;
//   (b) every key the inventory lists occurs, outside comments, in the file it names;
//   (c) every event it lists is listened to, dispatched, subscribed to, sent, routed or requested in its file;
//   (d) every handler it lists is defined (not only called) in its file;
//   (e) every file it names exists;
//   (f) every owner's heading is in its doc, the state ids of each mermaid block under it (up to the next heading
//       of the same or a higher level) are the inventory's, and no state diagram lies outside every owner.
// Each check runs once on the repository and once on an altered copy held in memory, which must report exactly
// the defect planted, so that none of them passes because it cannot fail. Renaming a key, an event, a handler
// or a state on one side only turns this red; docs/64's "Keeping the atlas true" says how to update both.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tokenize } from "espree";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const INVENTORY = "docs/state-machines/inventory.json";
export const AREAS = ["localStorage", "sessionStorage", "indexedDB", "memory", "d1", "kv"];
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
  if (token.type === "String") return keysInLiteral(token.value.slice(1, -1), next?.value === "+");
  if (token.type === "Template") {
    return keysInLiteral(token.value.replace(/^[`}]/, "").replace(/(?:\$\{|`)$/, ""), token.value.endsWith("${"));
  }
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

/** Whether a word occurs whole in code (a key ending in ":", "_" or "}" needs no boundary after it). */
export function wordIn(code, word) {
  const tail = /[\w$]$/.test(word) ? "(?![\\w$])" : "";
  return new RegExp(`(?<![\\w$])${escapeRe(word)}${tail}`).test(code);
}

/** Whether a key occurs in a file's code: through keysIn for a vt_* key, as a whole word outside comments else. */
export function keyOccurs(key, file, text) {
  if (key.startsWith("vt_")) return keysIn(file, text).some((k) => k.key === key);
  return wordIn(codeOf(file, text), key);
}

/** (b) The listed keys that do not occur in the file the inventory names for them. */
export function absentKeys(inventory, read) {
  const out = [];
  for (const o of inventory.owners) {
    for (const k of o.storageKeys) {
      const text = read(k.file);
      if (text !== null && !keyOccurs(k.key, k.file, text)) out.push(`${o.doc} ${o.id}: key "${k.key}" (${k.area}) does not occur in ${k.file}`);
    }
  }
  for (const k of inventory.keysNotOwned) {
    for (const file of k.files) {
      const text = read(file);
      if (text !== null && !keyOccurs(k.key, file, text)) out.push(`keysNotOwned: key "${k.key}" (${k.area}) does not occur in ${file}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// (c) events.

const quoted = (name) => `(["'\`])${escapeRe(name)}\\1`;

function triggerFound(code, name, file) {
  if (file.endsWith(".yml")) {
    const on = /^on:[ \t]*\n((?:[ \t]+.*\n|[ \t]*\n)*)/m.exec(code)?.[1] || "";
    return new RegExp(`^[ \\t]+${escapeRe(name)}:`, "m").test(on);
  }
  return new RegExp(`\\b${escapeRe(name)}\\s*\\([^)]*\\)\\s*\\{`).test(code);
}

/**
 * "METHOD /path": the path as a whole string (or the end of a template, or before a query), and the method in
 * the file; in the worker, within 400 characters of the path, which is where each router names it.
 */
function routeFound(code, name, file) {
  const [method, route] = name.split(" ");
  const at = [...code.matchAll(new RegExp(`(?<=["'\`}])${escapeRe(route)}(?=["'\`?])`, "g"))].map((m) => m.index);
  const said = (from, to) => new RegExp(`\\b${method}\\b`).test(code.slice(Math.max(0, from), to));
  if (!file.startsWith("workers/")) return at.length > 0 && said(0, code.length);
  return at.some((i) => said(i - 400, i + 400));
}

/** addEventListener("name", on<name> = or on<name>:, or a list of names each given to addEventListener in a forEach. */
function listensFound(code, name) {
  const direct = new RegExp(`addEventListener\\s*(?:\\?\\.)?\\(\\s*${quoted(name)}|\\.on${escapeRe(name)}\\s*=(?!=)|\\bon${escapeRe(name)}\\s*:`);
  if (direct.test(code)) return true;
  const each = /\[([^\]]*)\]\s*\.forEach\s*\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>[^;]{0,200}?addEventListener\s*(?:\?\.)?\(\s*\2\s*,/g;
  return [...code.matchAll(each)].some((m) => new RegExp(quoted(name)).test(m[1]));
}

export const EVENT_FOUND = {
  listens: listensFound,
  dispatches: (code, name) => new RegExp(`\\bnew\\s+(?:CustomEvent|Event|BroadcastChannel)\\s*\\(\\s*${quoted(name)}`).test(code),
  callback: (code, name) => new RegExp(`${name.split(".").map(escapeRe).join("\\s*\\??\\.\\s*")}\\s*(?:\\?\\.)?\\s*\\(`).test(code),
  beacon: (code, name) => new RegExp(`\\btrack\\s*(?:\\?\\.)?\\(\\s*${quoted(name)}`).test(code),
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

/** Whether a file defines a function of that name (a shell script: name() { or function name). */
export function definesFunction(file, text, name) {
  if (!isScript(file)) {
    return new RegExp(`^[ \\t]*(?:function[ \\t]+)?${escapeRe(name)}[ \\t]*\\(\\)[ \\t]*\\{|^[ \\t]*function[ \\t]+${escapeRe(name)}\\b`, "m").test(text);
  }
  const { tokens } = lex(text);
  return tokens.some((t, i) => t.type === "Identifier" && t.value === name && definitionAt(tokens, i));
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
// The inventory's own shape: hand-edited, so its order and vocabulary are checked too.

export function compareOwners(a, b) {
  return a.doc.localeCompare(b.doc) || a.id.localeCompare(b.id, "en", { numeric: true });
}

function ownerShape(o, prev, held) {
  const at = `${o.doc} ${o.id}`;
  const out = [];
  if (prev && compareOwners(prev, o) >= 0) out.push(`${at}: out of order or listed twice (owners are sorted by doc, then id)`);
  if (!o.heading?.startsWith(`### ${o.id}. `)) out.push(`${at}: heading "${o.heading}" does not name ${o.id}`);
  for (const k of o.storageKeys) {
    if (!AREAS.includes(k.area)) out.push(`${at}: key "${k.key}" has an unknown area "${k.area}"`);
    held.add(k.key);
  }
  for (const e of o.events) if (!KINDS.includes(e.kind)) out.push(`${at}: event "${e.name}" has an unknown kind "${e.kind}"`);
  return out;
}

/** The inventory's version, order, vocabulary, and keysNotOwned entries that an owner holds or that give no reason. */
export function shapeProblems(inventory) {
  const held = new Set();
  const out = inventory.version === 1 ? [] : [`version is ${inventory.version}; this test reads version 1`];
  inventory.owners.forEach((o, i) => out.push(...ownerShape(o, inventory.owners[i - 1], held)));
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
const SYNC_DOC = "docs/state-machines/accounts-and-sync.md";

test("the inventory is read: owners from every atlas document, sorted, each with a heading of its own id", () => {
  assert.ok(inventory.owners.length > 100, `control: the owners are read (${inventory.owners.length})`);
  assert.deepEqual([...new Set(inventory.owners.map((o) => o.doc))], DOCS.filter((d) => d.includes("/state-machines/") && !d.endsWith("research.md")));
  assert.deepEqual(shapeProblems(inventory), []);
});

test("control: the shape check reports an owner out of order, an unknown area and a key both owned and not owned", () => {
  const [a, b] = inventory.owners;
  const swapped = { ...inventory, owners: [b, a, ...inventory.owners.slice(2)] };
  assert.deepEqual(shapeProblems(swapped), [`${a.doc} ${a.id}: out of order or listed twice (owners are sorted by doc, then id)`]);
  const odd = editOwner(inventory, SYNC_DOC, "S4", (o) => ((o.storageKeys[0].area = "cookie"), o));
  assert.deepEqual(shapeProblems(odd), [`${SYNC_DOC} S4: key "vt_sync_owner_v1" has an unknown area "cookie"`]);
  const both = { ...inventory, keysNotOwned: [...inventory.keysNotOwned, { key: "vt_sync_owner_v1", area: "localStorage", files: ["js/sync.js"], reason: "x" }] };
  assert.deepEqual(shapeProblems(both), ['keysNotOwned: key "vt_sync_owner_v1" is held by an owner']);
});

test("(a) every vt_* key the client code uses, written out, built from a prefix or matched by a pattern, is in an owner or in keysNotOwned", () => {
  const used = CLIENT.flatMap((f) => keysIn(f, read(f)));
  assert.ok(used.some((k) => k.key === "vt_account_session_v1" && k.form === "literal"), "control: a literal key is read");
  assert.ok(used.some((k) => k.key === "vt_prof_" && k.form === "prefix"), "control: a template's prefix is read (js/storage.js scopedKey)");
  assert.ok(used.some((k) => k.key === "vt_days_v1" && k.form === "pattern"), "control: a key matched by js/boot-head.js's pattern is read");
  assert.deepEqual(unlistedKeys(inventory, read, CLIENT), []);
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

test("(b) every key the inventory lists occurs, outside comments, in the file it names", () => {
  assert.deepEqual(absentKeys(inventory, read), []);
});

test("control (b): a key renamed in code, a key left only in a comment, and a D1 table renamed in one file are each reported", () => {
  const key = 'const LS_ASIDE = "vt_sync_aside_v1";';
  const expected = [`${SYNC_DOC} S6: key "vt_sync_aside_v1" (localStorage) does not occur in js/sync.js`];
  assert.deepEqual(absentKeys(inventory, withFiles(read, alter("js/sync.js", key, 'const LS_ASIDE = "vt_sync_aside_v2";'))), expected);
  assert.deepEqual(absentKeys(inventory, withFiles(read, alter("js/sync.js", key, 'const LS_ASIDE = null; // "vt_sync_aside_v1"'))), expected);
  const table = withFiles(read, { "workers/entitlements/src/ledger.js": read("workers/entitlements/src/ledger.js").replaceAll("ledger_tx", "ledger_txn") });
  assert.deepEqual(absentKeys(inventory, table), ['docs/state-machines/billing-and-payments.md P2: key "ledger_tx" (d1) does not occur in workers/entitlements/src/ledger.js']);
});

test("(c) every event the inventory lists is listened to, dispatched, subscribed to, sent, routed or requested in its file", () => {
  assert.deepEqual(missingEvents(inventory, read), []);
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
  ["route", "POST /v1/me/trial", "workers/x.js", '["/v1/me/trial", accountRoute("POST", { POST: start })],', '["/v1/me/trial", accountRoute("GET", { GET: start })],']
];

test("control (c): each kind of event is found in code that has it and reported in the same code without it", () => {
  for (const [kind, name, file, has, lacks] of EVENT_CASES) {
    const one = { owners: [{ doc: "d.md", id: "X1", events: [{ name, kind, file }] }] };
    assert.deepEqual(missingEvents(one, withFiles(read, { [file]: has })), [], `${kind} ${name} is found in: ${has}`);
    assert.deepEqual(missingEvents(one, withFiles(read, { [file]: lacks })), [`d.md X1: event "${name}" is not ${VERB[kind]} in ${file}`], `${kind} ${name} is missed in: ${lacks}`);
  }
  const gone = withFiles(read, alter("js/sync.js", 'addEventListener?.("online"', 'addEventListener?.("offline"'));
  assert.deepEqual(missingEvents(inventory, gone), [`${SYNC_DOC} S1: event "online" is not listened to in js/sync.js`]);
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
