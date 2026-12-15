/**
 * DELETE /v1/me erases an account from every table in schema.js
 * (src/erasure.js; data/privacy/ropa.v1.json).
 *
 * The defect it guards: there was no way to delete an account except an
 * operator's hand-written SQL, and nothing listed which of thirty tables name
 * a person. A new table that holds an account id would be missed silently.
 *
 * The oracle is a scan, not the deletion's own list: two accounts are given a
 * row in every table that can hold one, through the real sign-in route where
 * there is one and by direct insert where the row comes from a webhook or an
 * operator. One account is erased. Then every table the database actually has
 * (read from sqlite_master, so a table added to schema.js later is scanned
 * too) is read row by row for anything that names the erased account: its id,
 * its email, its Google subject, its browser id, its checkout reference. Only
 * the tables the records of processing keep by law may still hold its licence
 * id, and never its id or email. The other account's rows must all survive.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { handleRequest } from "../src/index.js";
import { resetSchemaMemo } from "../src/db.js";
import { putEntitlement } from "../src/store.js";
import { ERASED_TABLES } from "../src/erasure.js";
import { payerEmailHmac } from "../src/payers.js";
import { createAccountEnv, createEntitlement } from "./fixtures.mjs";
import { readFileSync } from "node:fs";

const ROPA = JSON.parse(readFileSync(new URL("../../../data/privacy/ropa.v1.json", import.meta.url), "utf8"));
const KEPT_BY_LAW = new Set(ROPA.tables.filter((t) => t.onErasure === "kept_by_law").map((t) => t.table));
const BASE = "https://entitlements.test";
const NOW = 1800000000;

function req(method, path, opts = {}) {
  const headers = { ...(opts.body === undefined ? {} : { "content-type": "application/json" }), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) };
  return new Request(`${BASE}${path}`, { method, headers, ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }) });
}

async function call(request, env, deps) {
  const response = await handleRequest(request, env, deps);
  return { status: response.status, body: await response.json().catch(() => null) };
}

/** Sign in by email through the real routes: fills accounts, login_codes, sessions and the login rate limits. */
async function signIn(env, email, now) {
  let code = null;
  const fetchImpl = async (url, init) => {
    code = /\b(\d{6})\b/.exec(JSON.parse(init.body).text || "")[1];
    return { ok: true, status: 200 };
  };
  assert.equal((await call(req("POST", "/v1/auth/email/start", { body: { email } }), env, { now, fetchImpl })).status, 200);
  const verified = await call(req("POST", "/v1/auth/email/verify", { body: { email, code } }), env, { now: now + 1 });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return { token: verified.body.sessionToken, id: verified.body.account.id };
}

/** One person's rows in every table that can name them, beyond what signing in wrote. */
async function fill(db, p) {
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  await run("INSERT INTO identities (id, account_id, provider, subject, created_at) VALUES (?1, ?2, 'google', ?3, ?4)", `idn-${p.tag}`, p.id, p.subject, NOW);
  await run("INSERT INTO grants (id, account_id, kind, plan, starts_at, ends_at, source, created_at, updated_at) VALUES (?1, ?2, 'gift', 'pro', ?3, ?4, 'gift', ?3, ?3)", `grt-${p.tag}`, p.id, NOW, NOW + 86400);
  await run("INSERT INTO gift_codes (code_normalized, code_display, plan, days, created_at) VALUES (?1, ?1, 'pro', 30, ?2)", `GIFT${p.tag}`, NOW);
  await run("INSERT INTO gift_redemptions (id, code_normalized, account_id, grant_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5)", `red-${p.tag}`, `GIFT${p.tag}`, p.id, `grt-${p.tag}`, NOW);
  await run("INSERT INTO license_links (license_id, account_id, provider, created_at) VALUES (?1, ?2, 'creem', ?3)", p.licence, p.id, NOW);
  await run("INSERT INTO checkout_refs (ref, account_id, plan, provider, checkout_id, created_at, license_id) VALUES (?1, ?2, 'pro_monthly', 'creem', ?3, ?4, ?5)", p.ref, p.id, `ch_${p.tag}`, NOW, p.licence);
  await run("INSERT INTO checkout_attempts (account_id, ref, plan, currency, product_id, request_body, state, created_at, updated_at) VALUES (?1, ?2, 'pro_monthly', 'USD', 'prod_1', ?3, 'closed', ?4, ?4)", p.id, `${p.ref}-att`, JSON.stringify({ customer: { email: p.email } }), NOW);
  await run("INSERT INTO checkout_reviews (ref, account_id, license_id, kind, created_at) VALUES (?1, ?2, ?3, 'second_subscription', ?4)", `${p.ref}-rev`, p.id, p.licence, NOW);
  await run("INSERT INTO license_payers (license_id, account_id, provider, proof, created_at, updated_at) VALUES (?1, ?2, 'creem', 'checkout', ?3, ?3)", p.licence, p.id, NOW);
  await run("INSERT INTO payer_evidence (license_id, provider, email_hmac, created_at) VALUES (?1, 'creem', ?2, ?3)", p.licence, p.hmac, NOW);
  await run("INSERT INTO license_link_audit (id, license_id, from_account_id, to_account_id, reason, created_at) VALUES (?1, ?2, NULL, ?3, 'checkout', ?4)", `aud-${p.tag}`, p.licence, p.id, NOW);
  await run("INSERT INTO progress (account_id, profile_id, rev, doc, size_bytes, updated_at) VALUES (?1, 'p1', 1, '{}', 2, ?2)", p.id, NOW);
  await run("INSERT INTO reports (id, created_at, updated_at, kind, summary, account_id) VALUES (?1, ?2, ?2, 'bug', 'signed in', ?3)", `rep-${p.tag}`, NOW, p.id);
  await run("INSERT INTO reports (id, created_at, updated_at, kind, summary, contact) VALUES (?1, ?2, ?2, 'bug', 'signed out', ?3)", `rep2-${p.tag}`, NOW, ` ${p.email.toUpperCase()} `);
  await run("INSERT INTO events (received_at, cid, name, props) VALUES (?1, ?2, 'app_open', '{}')", NOW, p.cid);
  await run("INSERT INTO exposures (experiment, cid, variant, first_at) VALUES ('hero_copy', ?1, 'a', ?2)", p.cid, NOW);
  await run("INSERT INTO rate_limits (bucket, count, window_start) VALUES (?1, 1, ?2)", `evc:${p.cid}`, NOW);
  // The voice-type label the finder sent from this browser (voice-calibration.js), keyed by the same id
  await run("INSERT INTO voice_labels (cid, at, type, weight, cues) VALUES (?1, ?2, 'tenor', 1, '{\"low\":46,\"high\":67}')", p.cid, NOW);
  // Kept by law: the money, keyed by licence id only.
  await run("INSERT INTO revenue_events (id, provider, kind, provider_ref, license_id, currency, amount_minor, occurred_at, dated_by, mode, recorded_at) VALUES (?1, 'creem', 'charge', ?2, ?3, 'USD', 799, ?4, 'provider', 'live', ?4)", `rev-${p.tag}`, `pay_${p.tag}`, p.licence, NOW);
  // The admin log (admin-safety.js): an admin's gift to the person, and the person's own refused try at an admin route.
  await run("INSERT INTO admin_audit (id, actor_id, action, target, ref, status, detail, created_at) VALUES (?1, 'admin-op', 'grant.create', ?2, ?3, 'ok', 'gift 30d', ?4)", `adm1-${p.tag}`, p.id, `grt-${p.tag}`, NOW);
  await run("INSERT INTO admin_audit (id, actor_id, action, status, created_at) VALUES (?1, ?2, '/v1/admin/grants', 'forbidden', ?3)", `adm2-${p.tag}`, p.id, NOW);
  // How each of the person's sessions was opened. Its key is the session id, which names no one by itself.
  await run("INSERT OR IGNORE INTO session_methods (session_id, method, created_at) SELECT id, 'email', ?2 FROM sessions WHERE account_id = ?1", p.id, NOW);
  await run("INSERT INTO reconcile_findings (id, provider, check_name, subject, license_id, severity, first_seen_at, last_seen_at) VALUES (?1, 'creem', 'amount', ?2, ?2, 'low', ?3, ?3)", `fnd-${p.tag}`, p.licence, NOW);
}

const person = (tag) => ({ tag, email: `${tag}@example.test`, subject: `google-sub-${tag}`, licence: `${tag.toUpperCase()}`.repeat(43).slice(0, 43), ref: `ref_${tag}_0001`, cid: `cid${tag}00000000` });

/** Two people, each with a row everywhere a person can have one. */
async function world() {
  resetSchemaMemo();
  const env = createAccountEnv();
  const a = person("ana");
  const b = person("ben");
  Object.assign(a, await signIn(env, a.email, NOW));
  Object.assign(b, await signIn(env, b.email, NOW + 10));
  // The keyed fingerprint a provider's webhook files payer evidence under (payers.js), as the worker computes it
  a.hmac = await payerEmailHmac(env, a.email);
  b.hmac = await payerEmailHmac(env, b.email);
  assert.ok(a.hmac && b.hmac && a.hmac !== b.hmac, "control: the fixture env can fingerprint an address");
  await fill(env.DB, a);
  await fill(env.DB, b);
  return { env, a, b };
}

/** Every table the database holds, and its rows, read through SQLite's own catalogue. */
async function allRows(db) {
  const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()).results.map((r) => r.name);
  const out = new Map();
  for (const t of tables) out.set(t, (await db.prepare(`SELECT * FROM ${t}`).all()).results);
  return out;
}

/** Rows that still name a person, as "table: identifier", skipping the licence id where the law keeps it. */
async function traces(db, p) {
  const ids = [p.id, p.email, p.email.toUpperCase(), p.subject, p.cid, p.ref, p.hmac];
  const found = [];
  for (const [table, rows] of await allRows(db)) {
    for (const row of rows) {
      const text = JSON.stringify(row);
      for (const id of ids) if (text.includes(id)) found.push(`${table}: ${id}`);
      if (!KEPT_BY_LAW.has(table) && text.includes(p.licence)) found.push(`${table}: licence ${p.licence.slice(0, 6)}…`);
    }
  }
  return [...new Set(found)];
}

/** The session_methods rows of the person's sessions, read before those sessions go. */
const sessionIds = async (db, p) => (await db.prepare("SELECT id FROM sessions WHERE account_id = ?1").bind(p.id).all()).results.map((r) => r.id);
const methodsOf = async (db, ids) => (await db.prepare("SELECT session_id FROM session_methods").all()).results.filter((r) => ids.includes(r.session_id)).length;

const counts = async (db) => new Map([...(await allRows(db))].map(([t, rows]) => [t, rows.length]));
const erase = (env, p, body) => call(req("DELETE", "/v1/me", { token: p.token, body }), env, { now: NOW + 100 });

test("the scan sees both people before anything is erased (the oracle is not blind)", async () => {
  const { env, a } = await world();
  const found = await traces(env.DB, a);
  for (const table of ["accounts", "sessions", "login_codes", "identities", "grants", "gift_redemptions", "license_links", "checkout_refs", "checkout_attempts", "checkout_reviews", "license_payers", "payer_evidence", "license_link_audit", "progress", "reports", "events", "exposures", "rate_limits", "voice_labels", "admin_audit"]) {
    assert.ok(found.some((f) => f.startsWith(`${table}:`)), `before erasure the scan finds ${table}: ${found.join(", ")}`);
  }
});

test("DELETE /v1/me leaves nothing that names the account in any table, except the licence id where the law keeps it", async () => {
  const { env, a, b } = await world();
  const before = await counts(env.DB);
  const aSessions = await sessionIds(env.DB, a);
  assert.ok(aSessions.length > 0 && (await methodsOf(env.DB, aSessions)) > 0, "control: the person's sessions have their sign-in method on record");
  const done = await erase(env, a, { confirm: ` ${a.email.toUpperCase()} `, cid: a.cid });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(await traces(env.DB, a), []);
  assert.equal(await methodsOf(env.DB, aSessions), 0, "how the erased account's sessions were opened goes with them");
  // The calibration is marked to be worked out again without the label, as /v1/events/forget marks it
  assert.equal((await env.DB.prepare("SELECT changed_at FROM voice_calibration WHERE id = 1").first()).changed_at, NOW + 100);
  assert.equal(done.body.deleted.voice_labels, 1);
  assert.equal(done.body.deleted.voice_calibration, undefined, "the mark is not counted as a row of the person's");
  // Kept by law: the money is still there, under the licence id alone.
  const after = await allRows(env.DB);
  assert.equal(after.get("revenue_events").filter((r) => r.license_id === a.licence).length, 1);
  assert.equal((await call(req("GET", "/v1/me", { token: b.token }), env, { now: NOW + 101 })).status, 200, "the other account still signs in");
  assert.equal((await call(req("GET", "/v1/me", { token: a.token }), env, { now: NOW + 101 })).status, 401, "the erased account's session is gone");
  assert.equal(done.body.deleted.accounts, 1);
});

test("control: the other account keeps every one of its rows", async () => {
  const { env, a, b } = await world();
  const bBefore = await traces(env.DB, b);
  const bSessions = await sessionIds(env.DB, b);
  const bMethods = await methodsOf(env.DB, bSessions);
  await erase(env, a, { confirm: a.email, cid: a.cid });
  assert.deepEqual(await traces(env.DB, b), bBefore);
  assert.equal(await methodsOf(env.DB, bSessions), bMethods, "the other account's sign-in methods stay");
});

test("refused without the email typed back, for an operator, and while a subscription is open; nothing is deleted", async () => {
  const { env, a } = await world();
  const before = await counts(env.DB);
  const typo = await erase(env, a, { confirm: "ana@example.tst" });
  assert.deepEqual([typo.status, typo.body.reason], [400, "confirm_email"]);
  assert.deepEqual([(await erase(env, a, {})).body.reason], ["confirm_email"]);

  await putEntitlement(env.ENTITLEMENTS, createEntitlement({ licenseId: a.licence, provider: "creem", subscriptionId: "sub_ana", status: "active" }));
  const open = await erase(env, a, { confirm: a.email });
  assert.deepEqual([open.status, open.body.reason, open.body.provider], [409, "subscription_open", "creem"]);

  const admin = await signIn(env, "admin@example.test", NOW + 20);
  const operator = await call(req("DELETE", "/v1/me", { token: admin.token, body: { confirm: "admin@example.test" } }), env, { now: NOW + 100 });
  assert.deepEqual([operator.status, operator.body.reason], [403, "operator_account"]);

  const after = await counts(env.DB);
  for (const t of ["accounts", "license_links", "progress", "grants"]) assert.equal(after.get(t), before.get(t) + (t === "accounts" ? 1 : 0), t);
});

test("once the subscription has ended the account can be erased", async () => {
  const { env, a } = await world();
  await putEntitlement(env.ENTITLEMENTS, createEntitlement({ licenseId: a.licence, provider: "creem", subscriptionId: "sub_ana", status: "canceled", endedAt: NOW - 10 }));
  assert.equal((await erase(env, a, { confirm: a.email })).status, 200);
  assert.deepEqual((await traces(env.DB, a)).filter((t) => !t.includes(a.cid) && !t.startsWith("events") && !t.startsWith("exposures")), []);
});

test("without the browser id the account is still erased; its anonymous statistics stay until they are forgotten or expire", async () => {
  const { env, a } = await world();
  await erase(env, a, { confirm: a.email });
  const left = await traces(env.DB, a);
  assert.deepEqual(left.sort(), [`events: ${a.cid}`, `exposures: ${a.cid}`, `rate_limits: ${a.cid}`, `voice_labels: ${a.cid}`].sort());
});

/** A licence ana holds and ben pays for (a gift): the link is hers, the billing authority and the evidence his. */
async function gift(env, a, b, licence) {
  const run = (sql, ...args) => env.DB.prepare(sql).bind(...args).run();
  await run("INSERT INTO license_links (license_id, account_id, provider, created_at) VALUES (?1, ?2, 'creem', ?3)", licence, a.id, NOW);
  await run("INSERT INTO license_payers (license_id, account_id, provider, proof, created_at, updated_at) VALUES (?1, ?2, 'creem', 'checkout', ?3, ?3)", licence, b.id, NOW);
  await run("INSERT INTO payer_evidence (license_id, provider, email_hmac, created_at) VALUES (?1, 'creem', ?2, ?3)", licence, b.hmac, NOW);
}
const GIFT = "GIFTLICENCE".padEnd(43, "0");
const UNCLAIMED = "UNCLAIMED".padEnd(43, "0");
const evidenceOf = async (env, licence) => (await env.DB.prepare("SELECT email_hmac FROM payer_evidence WHERE license_id = ?1").bind(licence).first()) || null;

test("payer evidence goes with the buyer it fingerprints: a purchase not yet claimed goes, another buyer's evidence on a licence the account holds stays", async () => {
  const { env, a, b } = await world();
  await gift(env, a, b, GIFT);
  // A purchase ana made that no account has claimed yet: the webhook filed it under her address alone
  await env.DB.prepare("INSERT INTO payer_evidence (license_id, provider, email_hmac, created_at) VALUES (?1, 'creem', ?2, ?3)").bind(UNCLAIMED, a.hmac, NOW).run();
  assert.equal((await erase(env, a, { confirm: a.email, cid: a.cid })).status, 200);
  assert.equal(await evidenceOf(env, UNCLAIMED), null, "ana's unclaimed purchase still names her");
  assert.deepEqual(await evidenceOf(env, GIFT), { email_hmac: b.hmac }, "ben's evidence for the gift he paid was erased with ana");
  assert.equal((await env.DB.prepare("SELECT account_id FROM license_payers WHERE license_id = ?1").bind(GIFT).first()).account_id, b.id, "ben keeps the billing of the gift");
  assert.deepEqual(await traces(env.DB, a), []);
});

test("a payer cannot erase their account while a subscription they pay for still renews, held by them, by someone else, or not yet claimed", async () => {
  const active = (licenseId) => createEntitlement({ licenseId, provider: "creem", subscriptionId: `sub_${licenseId.slice(0, 6)}`, status: "active", periodEnd: NOW + 86400 * 20 });
  // Ben pays for ana's gift
  {
    const { env, a, b } = await world();
    await gift(env, a, b, GIFT);
    await putEntitlement(env.ENTITLEMENTS, active(GIFT));
    const refused = await erase(env, b, { confirm: b.email });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.reason, "subscription_open");
    // Ana holds the gift but cannot cancel what ben pays: her erasure is not held hostage to it
    assert.equal((await erase(env, a, { confirm: a.email })).status, 200);
    assert.equal((await env.DB.prepare("SELECT account_id FROM license_payers WHERE license_id = ?1").bind(GIFT).first()).account_id, b.id);
  }
  // Ben's purchase that no account has claimed yet, found only through the provider's evidence
  {
    const { env, b } = await world();
    await env.DB.prepare("INSERT INTO payer_evidence (license_id, provider, email_hmac, created_at) VALUES (?1, 'creem', ?2, ?3)").bind(UNCLAIMED, b.hmac, NOW).run();
    await putEntitlement(env.ENTITLEMENTS, active(UNCLAIMED));
    assert.equal((await erase(env, b, { confirm: b.email })).status, 409);
  }
  // Control: the same licences with their subscriptions ended do not hold the erasure
  {
    const { env, a, b } = await world();
    await gift(env, a, b, GIFT);
    await putEntitlement(env.ENTITLEMENTS, createEntitlement({ licenseId: GIFT, provider: "creem", subscriptionId: "sub_gift", status: "canceled", endedAt: NOW - 10 }));
    assert.equal((await erase(env, b, { confirm: b.email })).status, 200);
  }
});

test("signed out, the route asks for a session", async () => {
  const { env } = await world();
  const r = await call(req("DELETE", "/v1/me", { body: { confirm: "ana@example.test" } }), env, { now: NOW + 100 });
  assert.equal(r.status, 401);
});
