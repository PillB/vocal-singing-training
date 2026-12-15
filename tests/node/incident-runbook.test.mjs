// docs/launch/07-INCIDENT-RUNBOOK.md is read in a hurry, by one person, on the worst day the service has. Three parts
// of it rot quietly if nothing holds them: the clocks (a 72 copied from the GDPR into the Peruvian row), the secrets
// to rotate (a key added to wrangler.toml and to no runbook), and the processors (a new email sender in the records
// of processing whose incident nobody knows how to handle). These tests hold each to its source, and each has a
// control that plants the drift.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const RUNBOOK = "docs/launch/07-INCIDENT-RUNBOOK.md";
const read = (f) => readFileSync(f, "utf8");

/** The rows of the first table after a `## heading`, as arrays of trimmed cells (header and rule dropped). */
export function tableAfter(md, heading) {
  const at = md.indexOf(`\n## ${heading}\n`);
  if (at < 0) return null;
  const rest = md.slice(at + heading.length + 5);
  const end = rest.search(/\n## /);
  const lines = (end < 0 ? rest : rest.slice(0, end)).split("\n");
  const first = lines.findIndex((l) => l.startsWith("|"));
  if (first < 0) return [];
  const rows = [];
  for (const line of lines.slice(first + 2)) {
    if (!line.startsWith("|")) break;
    rows.push(line.slice(1, -1).split("|").map((c) => c.trim()));
  }
  return rows;
}

/** Every secret wrangler.toml tells the operator to set: its secrets block, and any `wrangler secret put NAME`. */
export function wranglerSecrets(toml) {
  const block = toml.slice(toml.indexOf("# --- Secrets"), toml.indexOf("[triggers]"));
  const listed = [...block.matchAll(/^#\s{2,}([A-Z][A-Z0-9_]{3,})\b/gm)].map((m) => m[1]);
  const put = [...toml.matchAll(/wrangler secret put ([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]);
  return [...new Set([...listed, ...put])].sort();
}

/** What the clocks table gets wrong against DS 016-2024-JUS arts. 34 to 36, as readable lines. */
export function clockProblems(rows) {
  const out = [];
  const by = (article) => (rows || []).find((r) => r[3] === `DS 016-2024-JUS art. ${article}`);
  const want = [
    ["34.1", /^48 hours\b/, "the ANPD is told within 48 hours"],
    ["34.3", /^48 hours\b/, "the people affected are told within 48 hours"],
    ["35", /^at once\b/, "every incident is recorded at once"],
    ["36", /^at once\b/, "a processor tells us at once"]
  ];
  for (const [article, deadline, says] of want) {
    const row = by(article);
    if (!row) out.push(`no clock for art. ${article} (${says})`);
    else if (!deadline.test(row[1])) out.push(`art. ${article}: "${row[1]}", but ${says}`);
  }
  // The clocks run from knowing, not from the incident itself
  for (const article of ["34.1", "34.3"]) {
    const row = by(article);
    if (row && !row[2].includes("tome conocimiento o constancia")) out.push(`art. ${article} starts "${row[2]}", not when it is known`);
  }
  return out;
}

/** Names that are in one list and not the other, both ways. */
function twoWays(have, want, haveName, wantName) {
  return [
    ...want.filter((n) => !have.includes(n)).map((n) => `${n}: in ${wantName}, no row in ${haveName}`),
    ...have.filter((n) => !want.includes(n)).map((n) => `${n}: a row in ${haveName}, not in ${wantName}`)
  ];
}

/** Secrets the rotation table and wrangler.toml disagree on. */
export function secretProblems(rows, secrets) {
  const named = (rows || []).map((r) => (/^`([A-Z][A-Z0-9_]+)`$/.exec(r[0]) || [])[1]).filter(Boolean);
  return twoWays(named, secrets, "the rotation table", "wrangler.toml");
}

/** Processors the runbook and the records of processing disagree on. */
export function processorProblems(rows, recipients) {
  return twoWays((rows || []).map((r) => r[0]), recipients.map((r) => r.who), "the runbook's processors", "the records of processing");
}

const MD = read(RUNBOOK);
const TOML = read("workers/entitlements/wrangler.toml");
const ROPA = JSON.parse(read("data/privacy/ropa.v1.json"));

test("the runbook's clocks are the regulation's: 48 hours to the ANPD and to the people, counted from knowing", () => {
  const rows = tableAfter(MD, "The clocks");
  assert.ok(rows && rows.length >= 4, "control: the clocks table is read");
  assert.deepEqual(clockProblems(rows), []);
});

test("control: a 72-hour ANPD clock, a missing people clock, or a clock counted from the incident is caught", () => {
  const rows = tableAfter(MD, "The clocks");
  const edit = (article, cell, value) => rows.map((r) => (r[3] === `DS 016-2024-JUS art. ${article}` ? r.map((c, i) => (i === cell ? value : c)) : r));
  assert.deepEqual(clockProblems(edit("34.1", 1, "72 hours")), ['art. 34.1: "72 hours", but the ANPD is told within 48 hours']);
  assert.deepEqual(clockProblems(rows.filter((r) => !r[3].endsWith("34.3"))), ["no clock for art. 34.3 (the people affected are told within 48 hours)"]);
  assert.deepEqual(clockProblems(edit("34.3", 2, "when the incident happened")), ['art. 34.3 starts "when the incident happened", not when it is known']);
});

test("every secret wrangler.toml asks for has a rotation row, and every row is a secret it asks for", () => {
  const secrets = wranglerSecrets(TOML);
  assert.ok(secrets.length >= 12 && secrets.includes("COMPLAINTS_KEY") && secrets.includes("LICENSE_ID_KEY"), `control: the secrets are read (${secrets.join(", ")})`);
  assert.deepEqual(secretProblems(tableAfter(MD, "Rotating a secret"), secrets), []);
});

test("control: a secret added to wrangler.toml with no rotation row, or a row for a secret that is gone, is caught", () => {
  const added = wranglerSecrets(TOML.replace("#   EVENTS_IP_KEY ", "#   SENTRY_DSN                     error reporting\n#   EVENTS_IP_KEY "));
  assert.deepEqual(secretProblems(tableAfter(MD, "Rotating a secret"), added), ["SENTRY_DSN: in wrangler.toml, no row in the rotation table"]);
  const gone = wranglerSecrets(TOML).filter((s) => s !== "STRIPE_WEBHOOK_SECRET");
  assert.deepEqual(secretProblems(tableAfter(MD, "Rotating a secret"), gone), ["STRIPE_WEBHOOK_SECRET: a row in the rotation table, not in wrangler.toml"]);
});

test("every recipient in the records of processing has a processor row, and the runbook names no other", () => {
  const rows = tableAfter(MD, "Processors");
  assert.ok(rows && rows.length >= 6, "control: the processors table is read");
  assert.deepEqual(processorProblems(rows, ROPA.recipients), []);
  // Control: a new sender in the records with no runbook row is caught
  assert.deepEqual(processorProblems(rows, [...ROPA.recipients, { who: "Postmark" }]), ["Postmark: in the records of processing, no row in the runbook's processors"]);
});
