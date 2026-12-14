/**
 * The records of processing match the database, the erasure and the privacy
 * page (qa/launch/ropa.mjs, data/privacy/ropa.v1.json).
 *
 * The defect it guards: a table added to schema.js that holds a person's data
 * and appears in no record, is not deleted with the account, and is not
 * disclosed. Before this test nothing listed the thirty tables at all. The
 * email provider is a recipient only while wrangler.toml's EMAIL_PROVIDER picks
 * it, so the page must name it then and must not name it otherwise.
 *
 * The table list is read from schema.js's own statements, the erased list
 * from erasure.js, and the recipients from privacy.html, so each control below
 * plants its defect in one of those and the check must name it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DOC, docBlock, recipientProblems, renderRopa, ropaProblems, schemaTables, shippedProblems, workerConfig } from "../../qa/launch/ropa.mjs";
import { SCHEMA_STATEMENTS } from "../../workers/entitlements/src/schema.js";
import { ERASED_TABLES } from "../../workers/entitlements/src/erasure.js";

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const ROPA = JSON.parse(read("data/privacy/ropa.v1.json"));
const PRIVACY = read("privacy.html");

test("every table schema.js creates has a record, every record a table, and the shipped files agree", () => {
  const tables = schemaTables();
  assert.ok(tables.length >= 30, `schema.js creates ${tables.length} tables`);
  assert.deepEqual(shippedProblems(), []);
});

test("control: a new table in schema.js with no record is caught", () => {
  const statements = [...SCHEMA_STATEMENTS, "CREATE TABLE IF NOT EXISTS voice_samples (account_id TEXT NOT NULL, audio BLOB)"];
  assert.deepEqual(ropaProblems(ROPA, schemaTables(statements), ERASED_TABLES, PRIVACY), ["voice_samples is created by schema.js but missing from the records of processing"]);
});

test("control: a table marked deleted that the erasure skips, or one it empties marked kept, is caught", () => {
  const skipped = ERASED_TABLES.filter((t) => t !== "progress");
  assert.deepEqual(ropaProblems(ROPA, schemaTables(), skipped, PRIVACY), ["progress is marked erased but DELETE /v1/me does not empty it"]);
  const ropa = structuredClone(ROPA);
  ropa.tables.find((t) => t.table === "reports").onErasure = "kept_by_law";
  ropa.tables.find((t) => t.table === "reports").law = "none really";
  assert.deepEqual(ropaProblems(ropa, schemaTables(), ERASED_TABLES, PRIVACY), ["reports is emptied by DELETE /v1/me but the records say kept_by_law"]);
});

test("control: a table kept after deletion must name the law that keeps it", () => {
  const ropa = structuredClone(ROPA);
  delete ropa.tables.find((t) => t.table === "revenue_events").law;
  assert.deepEqual(ropaProblems(ropa, schemaTables(), ERASED_TABLES, PRIVACY), ["revenue_events: kept after erasure but names no law that requires it"]);
});

test("control: a recipient the privacy page does not name is caught", () => {
  const before = PRIVACY.replaceAll("Mercado Pago", "un medio de pago");
  assert.notEqual(before, PRIVACY, "precondition: the page names Mercado Pago");
  assert.deepEqual(ropaProblems(ROPA, schemaTables(), ERASED_TABLES, before, workerConfig()), ["Mercado Pago receives data but privacy.html never names it"]);
});

// The email provider receives addresses only once EMAIL_PROVIDER picks it
// (docs/40-GO-LIVE-GATE.md step 7). Phase two's first version named all three
// while none was set, and this check required it; the browser test
// rt2-p2-privacy-recipients.spec.js caught it on 14 Dec 2026.
const SENDER = '<p>Si entras con tu correo, el código te lo envía <strong>Resend</strong> (Estados Unidos).</p>';
const ALL_THREE = '<p>un servicio de correo: <strong>Resend</strong>, <strong>Brevo</strong> o <strong>MailerSend</strong>, el que esté configurado</p>';
const EMAIL = ROPA.recipients.filter((r) => r.when);

test("the shipped page names an email provider exactly when wrangler.toml turns one on", () => {
  assert.deepEqual(EMAIL.map((r) => r.who), ["Resend", "Brevo", "MailerSend"], "precondition: the three providers carry a condition");
  assert.deepEqual(recipientProblems(ROPA.recipients, PRIVACY, workerConfig()), []);
});

test("control: an email provider is caught when it is on and unnamed, or named while off", () => {
  // Right: off and unnamed; on and named alone.
  assert.deepEqual(recipientProblems(EMAIL, PRIVACY, { EMAIL_PROVIDER: "" }), []);
  assert.deepEqual(recipientProblems(EMAIL, PRIVACY + SENDER, { EMAIL_PROVIDER: "resend" }), []);
  // Wrong: turned on and the page never says so.
  assert.deepEqual(recipientProblems(EMAIL, PRIVACY, { EMAIL_PROVIDER: "resend" }), ["Resend receives data but privacy.html never names it"]);
  // Wrong: phase two's sentence, all three named while none is set, and the two left over once one is.
  assert.deepEqual(recipientProblems(EMAIL, PRIVACY + ALL_THREE, { EMAIL_PROVIDER: "" }), [
    "Resend receives nothing while EMAIL_PROVIDER is off, but privacy.html names it",
    "Brevo receives nothing while EMAIL_PROVIDER is off, but privacy.html names it",
    "MailerSend receives nothing while EMAIL_PROVIDER is off, but privacy.html names it"
  ]);
  assert.deepEqual(recipientProblems(EMAIL, PRIVACY + ALL_THREE, { EMAIL_PROVIDER: "Brevo " }).length, 2);
});

test("control: wrangler.toml's EMAIL_PROVIDER is read, and a file without the line stops the check", () => {
  assert.deepEqual(workerConfig('EMAIL_FROM = ""\nEMAIL_PROVIDER = "MailerSend"\n'), { EMAIL_PROVIDER: "mailersend" });
  assert.deepEqual(workerConfig('EMAIL_PROVIDER = ""\n'), { EMAIL_PROVIDER: "" });
  assert.throws(() => workerConfig('# EMAIL_PROVIDER = "resend"\n'), /no EMAIL_PROVIDER line/);
});

test("the records doc shows the shipped records (refresh with node qa/launch/ropa.mjs --write)", () => {
  const md = read(DOC);
  assert.equal(docBlock(md), renderRopa(ROPA));
  const ropa = structuredClone(ROPA);
  ropa.tables[1].retention = "forever";
  assert.notEqual(docBlock(md), renderRopa(ropa), "control: an edited record no longer matches the doc");
});
