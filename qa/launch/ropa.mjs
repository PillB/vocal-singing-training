#!/usr/bin/env node
/**
 * The records of processing (data/privacy/ropa.v1.json) checked against the
 * database the worker creates, and rendered for counsel.
 *
 *   node qa/launch/ropa.mjs           print the problems, then the table
 *   node qa/launch/ropa.mjs --write   refresh docs/launch/06-RECORDS-OF-PROCESSING.md
 *
 * tests/node/ropa.test.mjs runs `ropaProblems` on the shipped files and on
 * planted defects, and fails when the doc's table is stale.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEMA_STATEMENTS } from "../../workers/entitlements/src/schema.js";
import { ERASED_TABLES } from "../../workers/entitlements/src/erasure.js";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const DOC = "docs/launch/06-RECORDS-OF-PROCESSING.md";
const START = "<!-- ropa:start (node qa/launch/ropa.mjs --write) -->";
const END = "<!-- ropa:end -->";
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

/** Every table schema.js creates, by name. */
export function schemaTables(statements = SCHEMA_STATEMENTS) {
  return statements.map((s) => /CREATE TABLE IF NOT EXISTS\s+([a-z_]+)/.exec(s)).filter(Boolean).map((m) => m[1]);
}

/** Problems with one entry's own fields. */
function entryProblems(t, values) {
  const out = [];
  for (const k of ["purpose", "data", "basis", "retention"]) if (!String(t[k] || "").trim()) out.push(`${t.table}: no ${k}`);
  if (!Object.hasOwn(values, t.onErasure)) out.push(`${t.table}: onErasure "${t.onErasure}" is not one of ${Object.keys(values).join(", ")}`);
  if (t.onErasure === "kept_by_law" && !String(t.law || "").trim()) out.push(`${t.table}: kept after erasure but names no law that requires it`);
  return out;
}

/**
 * Every disagreement between the records, the schema and the erasure.
 * @param {object} ropa The records.
 * @param {string[]} tables The tables schema.js creates.
 * @param {string[]} erased The tables DELETE /v1/me empties (erasure.js ERASED_TABLES).
 * @param {string} privacyHtml The privacy page, which must name every recipient that receives data.
 * @param {{[key: string]: string}} [config] wrangler.toml's values a recipient's `when` is read against.
 */
export function ropaProblems(ropa, tables, erased, privacyHtml, config = {}) {
  const out = [];
  const listed = ropa.tables.map((t) => t.table);
  for (const t of tables) if (!listed.includes(t)) out.push(`${t} is created by schema.js but missing from the records of processing`);
  for (const t of listed) if (!tables.includes(t)) out.push(`${t} is in the records of processing but schema.js does not create it`);
  for (const t of listed.filter((x, i) => listed.indexOf(x) !== i)) out.push(`${t} is listed twice`);
  for (const t of ropa.tables) out.push(...entryProblems(t, ropa.onErasureValues));
  for (const t of ropa.tables.filter((x) => x.onErasure === "erased")) if (!erased.includes(t.table)) out.push(`${t.table} is marked erased but DELETE /v1/me does not empty it`);
  for (const t of erased) {
    const entry = ropa.tables.find((x) => x.table === t);
    if (entry && !["erased", "anonymous"].includes(entry.onErasure)) out.push(`${t} is emptied by DELETE /v1/me but the records say ${entry.onErasure}`);
  }
  out.push(...recipientProblems(ropa.recipients, privacyHtml, config));
  return out;
}

/**
 * The privacy page against the recipients. One with `when` (an email provider
 * that EMAIL_PROVIDER picks) receives data only while every value it names is
 * set in wrangler.toml: the page names it then, and naming it otherwise lists a
 * company that receives nothing (docs/40-GO-LIVE-GATE.md step 7, GDPR art.
 * 13(1)(e), Ley 29733 art. 18). tests/rt2-p2-privacy-recipients.spec.js checks
 * the same rule on the rendered page, sentence by sentence.
 */
export function recipientProblems(recipients, privacyHtml, config = {}) {
  const out = [];
  for (const r of recipients) {
    const name = r.who.split(" (")[0];
    const on = !r.when || Object.entries(r.when).every(([k, v]) => String(config[k] || "").trim().toLowerCase() === v);
    const named = privacyHtml.includes(name);
    if (on && !named) out.push(`${r.who} receives data but privacy.html never names it`);
    if (!on && named) out.push(`${r.who} receives nothing while ${Object.keys(r.when).join(", ")} is off, but privacy.html names it`);
  }
  return out;
}

/** The values a recipient's `when` can name, as workers/entitlements/wrangler.toml sets them. */
export function workerConfig(toml = read("workers/entitlements/wrangler.toml")) {
  const m = /^EMAIL_PROVIDER\s*=\s*"([^"]*)"/m.exec(toml);
  if (!m) throw new Error("wrangler.toml has no EMAIL_PROVIDER line; qa/launch/ropa.mjs needs updating");
  return { EMAIL_PROVIDER: m[1].trim().toLowerCase() };
}

/** The records as a markdown table. */
export function renderRopa(ropa) {
  const cell = (s) => String(s || "").replace(/\|/g, "\\|");
  return [
    "| Table | Purpose | Personal data | Basis | Kept for | On account deletion |",
    "|---|---|---|---|---|---|",
    ...ropa.tables.map((t) => `| \`${t.table}\` | ${cell(t.purpose)} | ${cell(t.data)} | ${cell(t.basis)} | ${cell(t.retention)} | ${cell(ropa.onErasureValues[t.onErasure])}${t.law ? `: ${cell(t.law)}` : ""}${t.note ? ` (${cell(t.note)})` : ""} |`),
    "",
    "| Who receives data | Role | Where |",
    "|---|---|---|",
    ...ropa.recipients.map((r) => `| ${cell(r.who)} | ${cell(r.role)} | ${cell(r.where)} |`)
  ].join("\n");
}

/** The generated block of the doc, or null when its markers are gone. */
export function docBlock(md) {
  const a = md.indexOf(START);
  const b = md.indexOf(END);
  return a < 0 || b < a ? null : md.slice(a + START.length, b).trim();
}

/** The shipped files, checked. */
export function shippedProblems() {
  return ropaProblems(JSON.parse(read("data/privacy/ropa.v1.json")), schemaTables(), ERASED_TABLES, read("privacy.html"), workerConfig());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ropa = JSON.parse(read("data/privacy/ropa.v1.json"));
  const problems = shippedProblems();
  if (process.argv.includes("--write")) {
    const md = read(DOC);
    if (docBlock(md) === null) throw new Error(`${DOC} has lost its markers`);
    writeFileSync(path.join(ROOT, DOC), md.slice(0, md.indexOf(START) + START.length) + `\n${renderRopa(ropa)}\n` + md.slice(md.indexOf(END)));
  } else {
    console.log(problems.length ? problems.map((p) => `- ${p}`).join("\n") : "No problems.");
    console.log(renderRopa(ropa));
  }
  process.exitCode = problems.length ? 1 : 0;
}
