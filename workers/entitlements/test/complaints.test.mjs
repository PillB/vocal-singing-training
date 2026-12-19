/**
 * The Libro de Reclamaciones, driven through the worker's real router and a
 * real SQLite.
 *
 * Each test names the wrong behaviour it exists to catch, because each one is
 * a way the provider ends up liable:
 * - a consumer turned away for a field the law does not require (Code art. 24.2,
 *   24.4) or for not being signed in;
 * - two Hojas with one number, or a gap where a failed insert ate a number;
 * - a Hoja dated in UTC, so a complaint filed on 31 December in Lima is in the
 *   wrong year's book;
 * - a deadline counted past the legal one;
 * - personal data readable in the database, in a log, or in the operator's
 *   notification;
 * - a copy promised to the consumer that was never sent, or sent and not recorded;
 * - an answer that can be overwritten after it was given;
 * - a Hoja deleted before its two years, or kept for ever.
 *
 * The oracles are independent of the code under test: dates come from a
 * calendar (checked with Python's datetime, not with complaints-time.js), RUCs
 * are real public ones (SUNAT's and INDECOPI's own), and "no personal data in
 * the row" is a search of every stored column for what was typed.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { handleRequest } from "../src/index.js";
import { COMPLAINT_RETENTION_SECONDS, ensureSchema, resetSchemaMemo, sweepExpired } from "../src/db.js";
import { COMPLAINT_LIMITS_RATE, complaintNumber } from "../src/complaints-api.js";
import { HOJA_LEGENDS, PENDING, isValidRuc, sanitizeComplaint } from "../src/complaints.js";
import { addWeekdays, answerDueDate, limaDate, weekdaysLeft } from "../src/complaints-time.js";
import { decodeKeySecret } from "../src/complaints-crypto.js";
import { createAccountEnv, TEST_ORIGIN, asGoogleIfAdmin } from "./fixtures.mjs";

const BASE = "https://entitlements.test";
/** 32 bytes, base64: a sealing key for the tests. */
const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 9).toString("base64");
/** Monday 2026-12-07, 09:30 in Lima (14:30 UTC). */
const MONDAY = 1796653800;
/** 2027-01-01 03:00 UTC, which is 2026-12-31 22:00 in Lima. */
const NEW_YEARS_EVE_LIMA = 1798772400;
const DAY = 86400;

/** What a consumer types; every value here is searched for in the database afterwards. */
const SECRET_BITS = {
  name: "Rosa Quispe Mamani",
  doc: "45879123",
  address: "Jr. Los Geranios 742, Surquillo",
  phone: "987654321",
  email: "rosa.quispe@example.pe",
  detail: "Me cobraron dos veces la suscripción anual del mes de noviembre",
  request: "Devolución del cobro duplicado"
};

function hoja(overrides) {
  return {
    kind: "reclamo",
    consumer: {
      name: SECRET_BITS.name,
      docType: "DNI",
      docNumber: SECRET_BITS.doc,
      address: SECRET_BITS.address,
      phone: SECRET_BITS.phone,
      email: SECRET_BITS.email
    },
    item: { type: "servicio", description: "Pro anual", amount: "119.90", currency: "PEN" },
    detail: SECRET_BITS.detail,
    request: SECRET_BITS.request,
    answerBy: "email",
    locale: "es",
    ...(overrides || {})
  };
}

function env(overrides) {
  resetSchemaMemo();
  return createAccountEnv({
    COMPLAINTS_KEY: KEY,
    LIBRO_PROVIDER_NAME: "Persona Natural de Prueba",
    LIBRO_PROVIDER_RUC: "10456789012",
    LIBRO_PROVIDER_ADDRESS: "Av. Ejemplo 123, Lima",
    ...(overrides || {})
  });
}

/** A fetch that records every email and answers like the provider. */
function mailbox(status) {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: (status || 200) < 300, status: status || 200 };
  };
  return { sent, fetchImpl };
}

async function call(request, e, deps) {
  const response = await handleRequest(request, e, deps);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

function file(e, body, opts) {
  const o = opts || {};
  return call(
    new Request(`${BASE}/v1/complaints`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Origin: o.origin === undefined ? TEST_ORIGIN : o.origin,
        "cf-connecting-ip": o.ip || "203.0.113.9"
      },
      body: JSON.stringify(body)
    }),
    e,
    { now: o.now === undefined ? MONDAY : o.now, fetchImpl: (o.mail && o.mail.fetchImpl) || mailbox().fetchImpl }
  );
}

async function signIn(e, email, now) {
  let code = null;
  const fetchImpl = async (url, init) => {
    code = /\b(\d{6})\b/.exec(JSON.parse(init.body).text || "")[1];
    return { ok: true, status: 200 };
  };
  const post = (path, body, at, deps) =>
    call(new Request(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), e, { now: at, ...deps });
  await post("/v1/auth/email/start", { email }, now, { fetchImpl });
  const verified = await post("/v1/auth/email/verify", { email, code }, now + 1);
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.ok(verified.body.sessionToken, "control: a session was issued");
  await asGoogleIfAdmin(e, verified.body);
  return verified.body.sessionToken;
}

// Stands for "the operator, freshly signed in with Google just before this call".
const ADMIN = Symbol("fresh admin session");

async function admin(e, method, path, token, body, deps) {
  if (token === ADMIN) {
    return admin(e, method, path, await signIn(e, "admin@example.test", deps.now - 10), body, deps);
  }
  return call(
    new Request(`${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    }),
    e,
    deps
  );
}

async function rows(e) {
  return (await e.DB.prepare("SELECT * FROM complaints ORDER BY seq").all()).results;
}

test("LR1 a Hoja is filed with no account, numbered N° 000000001-2026, dated in Lima, with the full copy back", async () => {
  const e = env();
  const res = await file(e, hoja());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const c = res.body.complaint;
  assert.equal(c.number, "000000001-2026");
  assert.equal(c.filedLocal, "2026-12-07 09:30", "Lima wall clock, UTC-5");
  assert.match(c.text, /HOJA DE RECLAMACIÓN N° 000000001-2026/);
  assert.match(c.text, /Fecha: 07\/12\/2026 · Hora de presentación: 09:30/);
  assert.match(c.text, /Proveedor: Persona Natural de Prueba · RUC: 10456789012/);
  assert.match(c.text, new RegExp(SECRET_BITS.detail));
  for (const legend of HOJA_LEGENDS) {
    assert.ok(c.text.includes(legend), `the copy carries Anexo I's legend: ${legend}`);
  }
  assert.match(c.text, /Destinatario: consumidor/);
});

test("LR2 a Hoja filed at 22:00 on 31 December in Lima is in that year's book, not the next (UTC says 1 January)", async () => {
  const e = env();
  const res = await file(e, hoja(), { now: NEW_YEARS_EVE_LIMA });
  assert.equal(res.body.complaint.number, "000000001-2026");
  assert.equal(res.body.complaint.filedLocal, "2026-12-31 22:00");
  // And the next year starts again at 1.
  const next = await file(e, hoja(), { now: NEW_YEARS_EVE_LIMA + 3 * 3600, ip: "203.0.113.10" });
  assert.equal(next.body.complaint.number, "000000001-2027");
});

test("LR3 the deadline is 15 weekdays after the Lima filing date and never later than the legal one", () => {
  // Calendar oracle (Python datetime): Monday 7 Dec 2026 + 15 weekdays = Monday 28 Dec.
  assert.equal(answerDueDate(MONDAY), "2026-12-28");
  // Filed on a Saturday: the count starts on Monday.
  assert.equal(addWeekdays("2026-12-05", 15), "2026-12-25");
  // Across a year end, filed on 31 Dec (Thursday).
  assert.equal(answerDueDate(NEW_YEARS_EVE_LIMA), "2027-01-21");
  // The conservative direction, stated: 8, 9 and 25 December are national
  // holidays, so the legal deadline for a 7 December filing is later than 28
  // December. Ours is earlier, never later.
  assert.ok("2026-12-28" < "2026-12-31");
  assert.equal(weekdaysLeft("2026-12-07", "2026-12-28"), 15);
  assert.equal(weekdaysLeft("2026-12-28", "2026-12-28"), 0);
  assert.equal(weekdaysLeft("2026-12-29", "2026-12-28"), -1);
  assert.equal(limaDate(NEW_YEARS_EVE_LIMA), "2026-12-31");
});

test("LR4 only the legal minimum is required: name, document, address OR email, detail; everything else is optional", async () => {
  const e = env();
  const bare = {
    consumer: { name: "Ana Pérez", docType: "DNI", docNumber: "12345678", address: "Calle 1, Lima" },
    detail: "No funciona el micrófono"
  };
  const okAddress = await file(e, bare);
  assert.equal(okAddress.status, 200, "no email, phone, amount, request or kind: still a complaint");
  assert.equal(okAddress.body.complaint.copyStatus, "no_email");
  const okEmail = await file(e, { consumer: { name: "Ana Pérez", docNumber: "12345678", email: "ana@example.pe" }, detail: "x y z" }, { ip: "203.0.113.11" });
  assert.equal(okEmail.status, 200, "an email instead of an address is enough");
  // A passport is not refused: the Hoja says "DNI / CE" but a foreign consumer has neither.
  const passport = await file(e, { consumer: { name: "John Smith", docType: "PAS", docNumber: "X1234567", email: "j@example.com" }, detail: "Charged twice" }, { ip: "203.0.113.12" });
  assert.equal(passport.status, 200);

  const empty = await file(e, { consumer: {}, detail: "" }, { ip: "203.0.113.13" });
  assert.equal(empty.status, 400);
  assert.deepEqual(empty.body.fields, ["missing_name", "missing_document", "missing_contact", "missing_detail"]);
  const badDni = await file(e, { ...bare, consumer: { ...bare.consumer, docNumber: "1234567" } }, { ip: "203.0.113.13" });
  assert.deepEqual(badDni.body.fields, ["bad_document"]);
  assert.equal((await rows(e)).length, 3, "the refusals stored nothing");
});

test("LR5 the answer channel follows what the consumer gave and never refuses the Hoja", () => {
  const onlyAddress = sanitizeComplaint({ consumer: { name: "Ana", docNumber: "12345678", address: "Calle 1" }, detail: "x", answerBy: "email" });
  assert.equal(onlyAddress.ok, true);
  assert.equal(onlyAddress.hoja.answerBy, "letter");
  const onlyEmail = sanitizeComplaint({ consumer: { name: "Ana", docNumber: "12345678", email: "a@b.pe" }, detail: "x", answerBy: "letter" });
  assert.equal(onlyEmail.hoja.answerBy, "email");
  const both = sanitizeComplaint({ consumer: { name: "Ana", docNumber: "12345678", email: "a@b.pe", address: "Calle 1" }, detail: "x", answerBy: "letter" });
  assert.equal(both.hoja.answerBy, "letter");
  const typo = sanitizeComplaint({ consumer: { name: "Ana", docNumber: "12345678", email: "not-an-email", address: "Calle 1" }, detail: "x" });
  assert.deepEqual(typo.fields, ["bad_email"], "a mistyped email is pointed out rather than silently dropped");
});

test("LR6 twenty-five Hojas filed at once get 1..25, no number twice and none skipped", async () => {
  const e = env({ COMPLAINTS_ENABLED: "true" });
  const filings = Array.from({ length: 25 }, (_, i) => file(e, hoja(), { ip: `198.51.100.${i + 1}` }));
  const numbers = (await Promise.all(filings)).map((r) => {
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.complaint.number;
  });
  const expected = Array.from({ length: 25 }, (_, i) => complaintNumber(2026, i + 1));
  assert.deepEqual([...numbers].sort(), expected);
});

test("LR7 an insert that fails gives its number back: the next Hoja is not numbered after a hole", async () => {
  const e = env();
  await ensureSchema(e.DB);
  const real = e.DB.batch.bind(e.DB);
  let failOnce = true;
  e.DB.batch = async (statements) => {
    if (failOnce && statements.length === 2) {
      failOnce = false;
      // The counter bump runs, then the row insert fails: the batch must roll both back.
      statements = [statements[0], e.DB.prepare("INSERT INTO complaints (id) VALUES (NULL)")];
    }
    return real(statements);
  };
  await assert.rejects(file(e, hoja()));
  const res = await file(e, hoja(), { ip: "203.0.113.20" });
  assert.equal(res.body.complaint.number, "000000001-2026", "number 1 was given back, not skipped");
});

test("LR8 nothing the consumer typed is readable in the database; the admin window reads it all", async () => {
  const e = env();
  await file(e, hoja());
  const stored = JSON.stringify(await rows(e));
  for (const [field, value] of Object.entries(SECRET_BITS)) {
    assert.equal(stored.includes(value), false, `${field} is stored in the clear`);
  }
  assert.equal(stored.includes("Quispe"), false);
  // Control: the same database, opened by the worker for an admin, shows everything.
  const token = await signIn(e, "admin@example.test", MONDAY + 60);
  const list = await admin(e, "GET", "/v1/admin/complaints", token, undefined, { now: MONDAY + 120 });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const one = list.body.complaints[0];
  assert.equal(one.hoja.consumer.name, SECRET_BITS.name);
  assert.equal(one.hoja.consumer.docNumber, SECRET_BITS.doc);
  assert.equal(one.integrity, "ok");
  assert.match(one.text, /Destinatario: proveedor/);
});

test("LR9 a sealed Hoja copied onto another row does not open there, and a changed row is flagged", async () => {
  const e = env();
  await file(e, hoja());
  await file(e, hoja({ detail: "Otro reclamo distinto" }), { ip: "203.0.113.21" });
  const [first, second] = await rows(e);
  await e.DB.prepare("UPDATE complaints SET sealed = ?1 WHERE id = ?2").bind(first.sealed, second.id).run();
  await e.DB.prepare("UPDATE complaints SET kind = 'queja' WHERE id = ?1").bind(first.id).run();
  const token = await signIn(e, "admin@example.test", MONDAY + 60);
  const list = await admin(e, "GET", "/v1/admin/complaints", token, undefined, { now: MONDAY + 120 });
  const byNumber = Object.fromEntries(list.body.complaints.map((c) => [c.number, c]));
  assert.equal(byNumber["000000002-2026"].integrity, "unreadable:does_not_open", "a swapped ciphertext must not open as this row");
  assert.equal(byNumber["000000002-2026"].hoja, null);
  assert.equal(byNumber["000000001-2026"].integrity, "mismatch", "a box changed after filing no longer matches its fingerprint");
});

test("LR10 without a valid 256-bit sealing key the book stores nothing and says it is off", async () => {
  for (const key of [undefined, "", Buffer.alloc(16, 1).toString("base64"), "not base64 at all!"]) {
    const e = env({ COMPLAINTS_KEY: key });
    const res = await file(e, hoja());
    assert.equal(res.status, 503, `key ${String(key)}`);
    assert.equal(res.body.reason, "complaints_disabled");
    await ensureSchema(e.DB);
    assert.equal((await rows(e)).length, 0);
  }
  assert.equal(decodeKeySecret(KEY).length, 32, "control: the test key is a real one");
  const health = await call(new Request(`${BASE}/v1/health`), env({ COMPLAINTS_KEY: "" }));
  assert.equal(health.body.complaintsEnabled, false);
  assert.equal((await call(new Request(`${BASE}/v1/health`), env())).body.complaintsEnabled, true);
});

test("LR11 the copy goes to the consumer at once, with the Hoja, and the row records that it went", async () => {
  const e = env({ ADMIN_EMAILS: "admin@example.test" });
  const mail = mailbox(200);
  const res = await file(e, hoja(), { mail });
  assert.equal(res.body.complaint.emailed, true);
  assert.equal(res.body.complaint.copyStatus, "sent");
  const toConsumer = mail.sent.find((m) => JSON.stringify(m.body.to).includes(SECRET_BITS.email));
  assert.ok(toConsumer, "an email went to the address the consumer gave");
  assert.match(toConsumer.body.subject, /Hoja de Reclamación N° 000000001-2026/);
  assert.ok(toConsumer.body.text.includes(SECRET_BITS.detail));
  assert.ok(toConsumer.body.text.includes(HOJA_LEGENDS[2]));
  const [row] = await rows(e);
  assert.equal(row.copy_status, "sent");
  assert.equal(Number(row.copy_sent_at), MONDAY);

  // The operator is told a Hoja arrived and when it is due, and nothing the consumer typed.
  const toOperator = mail.sent.find((m) => JSON.stringify(m.body.to).includes("admin@example.test"));
  assert.ok(toOperator, "the operator is notified");
  assert.match(toOperator.body.text, /28\/12\/2026/);
  for (const value of Object.values(SECRET_BITS)) {
    assert.equal(JSON.stringify(toOperator.body).includes(value), false, `operator email carries ${value}`);
  }
});

test("LR12 a copy that could not be sent is said so, not claimed, and the Hoja is still filed", async () => {
  const failing = await file(env(), hoja(), { mail: mailbox(500) });
  assert.equal(failing.status, 200);
  assert.equal(failing.body.complaint.emailed, false);
  assert.equal(failing.body.complaint.copyStatus, "failed");
  const noProvider = await file(env({ EMAIL_PROVIDER: "", RESEND_API_KEY: "" }), hoja());
  assert.equal(noProvider.body.complaint.copyStatus, "not_configured");
  assert.equal(noProvider.body.complaint.emailed, false);
});

test("LR13 filing logs the number and the copy's outcome, never a field the consumer typed", async () => {
  const lines = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const level of Object.keys(original)) console[level] = (...args) => lines.push(args.join(" "));
  try {
    await file(env(), hoja(), { mail: mailbox(500) });
  } finally {
    Object.assign(console, original);
  }
  assert.ok(lines.some((l) => l.includes("000000001-2026")), "control: the filing was logged");
  for (const value of Object.values(SECRET_BITS)) {
    assert.equal(lines.join("\n").includes(value), false, `logged ${value}`);
  }
});

test("LR14 another site's page cannot file, and a flood is capped per address while another address still files", async () => {
  const e = env();
  const foreign = await file(e, hoja(), { origin: "https://evil.example" });
  assert.equal(foreign.status, 403);
  const [perHour] = COMPLAINT_LIMITS_RATE.perIp;
  for (let i = 0; i < perHour; i += 1) {
    assert.equal((await file(e, hoja(), { ip: "192.0.2.50" })).status, 200);
  }
  const over = await file(e, hoja(), { ip: "192.0.2.50" });
  assert.equal(over.status, 429);
  assert.equal(over.body.reason, "rate_limited");
  assert.equal((await file(e, hoja(), { ip: "192.0.2.51" })).status, 200, "another consumer is not affected");
  // And no address was written down: the bucket keys are keyed pseudonyms.
  const buckets = JSON.stringify((await e.DB.prepare("SELECT bucket FROM rate_limits").all()).results);
  assert.equal(buckets.includes("192.0.2.50"), false);
});

test("LR15 only an admin reads the book; overdue Hojas are counted", async () => {
  const e = env();
  await file(e, hoja());
  assert.equal((await admin(e, "GET", "/v1/admin/complaints", null, undefined, { now: MONDAY + 60 })).status, 401);
  const member = await signIn(e, "someone@example.test", MONDAY + 60);
  assert.equal((await admin(e, "GET", "/v1/admin/complaints", member, undefined, { now: MONDAY + 120 })).status, 403);
  // These steps are days apart and admin work needs a Google sign-in from the
  // last 12 hours, so each call signs the operator in again just before it.
  const token = ADMIN;
  const onTime = await admin(e, "GET", "/v1/admin/complaints", token, undefined, { now: MONDAY + 120 });
  assert.equal(onTime.body.complaints[0].daysLeft, 15);
  assert.equal(onTime.body.counts.overdue, 0);
  // 28 December in Lima, the due date itself: still on time, with no day left.
  const dueDay = await admin(e, "GET", "/v1/admin/complaints", token, undefined, { now: MONDAY + 21 * DAY });
  assert.equal(dueDay.body.complaints[0].daysLeft, 0);
  assert.equal(dueDay.body.complaints[0].overdue, false, "the due date is not overdue");
  assert.equal(dueDay.body.counts.overdue, 0, "nor counted as overdue");
  // 29 December in Lima: one weekday past the 28th.
  const late = await admin(e, "GET", "/v1/admin/complaints", token, undefined, { now: MONDAY + 22 * DAY });
  assert.equal(late.body.complaints[0].overdue, true);
  assert.equal(late.body.complaints[0].daysLeft, -1);
  assert.equal(late.body.counts.overdue, 1);
});

test("LR16 an answer is recorded once, sealed, with its date; a second answer is refused", async () => {
  const e = env();
  await file(e, hoja());
  const [row] = await rows(e);
  // These steps are days apart and admin work needs a Google sign-in from the
  // last 12 hours, so each call signs the operator in again just before it.
  const token = ADMIN;
  const mail = mailbox(200);
  const answerText = "Confirmamos el cobro duplicado y lo devolvimos el 9 de diciembre.";
  const first = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer: answerText, channel: "email" }, { now: MONDAY + 2 * DAY, fetchImpl: mail.fetchImpl });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.complaint.status, "answered");
  assert.equal(first.body.complaint.answer.communicatedOn, "2026-12-09");
  assert.ok(mail.sent.some((m) => m.body.text.includes(answerText) && JSON.stringify(m.body.to).includes(SECRET_BITS.email)), "the answer went to the consumer");
  const [stored] = await rows(e);
  assert.equal(String(stored.answer_sealed).includes("duplicado"), false, "the answer is sealed too");

  const second = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer: "Otra respuesta distinta", channel: "other", communicatedOn: "2026-12-10" }, { now: MONDAY + 3 * DAY });
  assert.equal(second.status, 409);
  // Nor by email: the consumer must not get a second, different answer the book refuses to record.
  const sentBefore = mail.sent.length;
  const third = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer: "Otra respuesta distinta", channel: "email" }, { now: MONDAY + 3 * DAY, fetchImpl: mail.fetchImpl });
  assert.equal(third.status, 409);
  assert.equal(mail.sent.length, sentBefore, "no second answer was emailed");
  const list = await admin(e, "GET", "/v1/admin/complaints?status=all", token, undefined, { now: MONDAY + 3 * DAY });
  assert.equal(list.body.complaints[0].answer.text, answerText, "the first answer stands");
});

test("LR17 an answer sent another way needs a real date between filing and today; a failed email stores nothing", async () => {
  const e = env();
  await file(e, hoja());
  const [row] = await rows(e);
  // Every step is on the same afternoon, three days after filing, so one Google
  // sign-in that morning covers them all.
  const token = await signIn(e, "admin@example.test", MONDAY + 3 * DAY - 60);
  const answer = "Le enviamos una carta con la devolución.";
  for (const date of ["2026-12-06", "2026-12-20", "2026-02-30", ""]) {
    const res = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer, channel: "other", communicatedOn: date }, { now: MONDAY + 3 * DAY });
    assert.equal(res.status, 400, `date ${date}`);
  }
  const failed = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer, channel: "email" }, { now: MONDAY + 3 * DAY, fetchImpl: mailbox(500).fetchImpl });
  assert.equal(failed.status, 502);
  assert.equal((await rows(e))[0].status, "open", "nothing recorded when the answer did not go");
  const letter = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer, channel: "other", communicatedOn: "2026-12-09" }, { now: MONDAY + 3 * DAY });
  assert.equal(letter.status, 200);
  assert.equal(letter.body.complaint.answer.communicatedOn, "2026-12-09");
});

test("LR22 no answer is emailed that could not then be recorded: no current key, or a Hoja that does not open", async () => {
  // Wrong behaviour: the answer is emailed first and sealed after, so with only
  // the previous key configured (a rotation half done) the consumer gets an
  // answer the book never records, and the provider cannot prove it answered.
  const e = env();
  await file(e, hoja());
  const [row] = await rows(e);
  // These steps are days apart and admin work needs a Google sign-in from the
  // last 12 hours, so each call signs the operator in again just before it.
  const token = ADMIN;
  const answer = "Confirmamos el cobro duplicado y lo devolvimos hoy.";
  e.COMPLAINTS_KEY = "";
  e.COMPLAINTS_KEY_PREVIOUS = KEY;
  const listed = await admin(e, "GET", "/v1/admin/complaints", token, undefined, { now: MONDAY + DAY });
  assert.equal(listed.body.complaints[0].integrity, "ok", "control: the previous key still opens the Hoja");
  const mail = mailbox(200);
  const halfRotated = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer, channel: "email" }, { now: MONDAY + DAY, fetchImpl: mail.fetchImpl });
  assert.equal(halfRotated.status, 503);
  assert.equal(halfRotated.body.reason, "complaints_disabled");
  assert.equal(mail.sent.length, 0, "nothing was emailed");
  assert.equal((await rows(e))[0].status, "open");

  e.COMPLAINTS_KEY = OTHER_KEY;
  e.COMPLAINTS_KEY_PREVIOUS = "";
  const unreadable = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer, channel: "email" }, { now: MONDAY + DAY, fetchImpl: mail.fetchImpl });
  assert.equal(unreadable.status, 409);
  assert.equal(unreadable.body.reason, "unreadable", "said as it is, not as a missing email address");
  assert.equal(mail.sent.length, 0);

  e.COMPLAINTS_KEY = KEY;
  const fixed = await admin(e, "POST", "/v1/admin/complaints/answer", token, { id: row.id, answer, channel: "email" }, { now: MONDAY + DAY, fetchImpl: mail.fetchImpl });
  assert.equal(fixed.status, 200, "control: with the key back the same answer goes and is recorded");
  assert.equal(mail.sent.length, 1);
});

test("LR23 one address gets at most three copies a day from the form; the fourth Hoja is filed, not mailed, and says so", async () => {
  // Wrong behaviour: anyone can type anyone's address, so with no cap the book
  // mails a stranger's inbox all day under the provider's name, from many
  // connections, each within its own per-address limit.
  const e = env();
  const mail = mailbox(200);
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    const res = await file(e, hoja(), { ip: `198.51.100.${40 + i}`, mail });
    assert.equal(res.status, 200, "every Hoja is filed");
    statuses.push(res.body.complaint.copyStatus);
  }
  assert.deepEqual(statuses, ["sent", "sent", "sent", "limited"]);
  const toConsumer = mail.sent.filter((m) => JSON.stringify(m.body.to).includes(SECRET_BITS.email));
  assert.equal(toConsumer.length, 3);
  const other = await file(e, hoja({ consumer: { ...hoja().consumer, email: "otra.persona@example.pe" } }), { ip: "198.51.100.50", mail });
  assert.equal(other.body.complaint.copyStatus, "sent", "control: another address is not held up");
  const fourth = (await rows(e))[3];
  assert.equal(fourth.copy_status, "limited");
  assert.equal(JSON.stringify(await e.DB.prepare("SELECT * FROM rate_limits").all()).includes(SECRET_BITS.email), false, "the cap's bucket does not name the address");
});

test("LR18 a Hoja is kept two years and ninety days from the later of filing and answer, then deleted", async () => {
  const e = env();
  await file(e, hoja());
  await file(e, hoja(), { ip: "203.0.113.30", now: MONDAY + 1 });
  const [a, b] = await rows(e);
  // b was answered a year after filing.
  await e.DB.prepare("UPDATE complaints SET status = 'answered', answered_at = ?2 WHERE id = ?1").bind(b.id, MONDAY + 365 * DAY).run();
  const justInside = MONDAY + COMPLAINT_RETENTION_SECONDS - DAY;
  await sweepExpired(e.DB, justInside);
  assert.equal((await rows(e)).length, 2, "nothing goes before its time");
  await sweepExpired(e.DB, MONDAY + COMPLAINT_RETENTION_SECONDS + DAY);
  assert.deepEqual((await rows(e)).map((r) => r.id), [b.id], "the unanswered one went; the one answered later stays");
  assert.ok(COMPLAINT_RETENTION_SECONDS >= 2 * 365 * DAY, "never under the two years art. 12 requires");
  // The counter is never swept: the next Hoja of 2026 is not number 1 again.
  const next = await file(e, hoja(), { ip: "203.0.113.31", now: MONDAY + 2 });
  assert.equal(next.body.complaint.number, "000000003-2026");
  void a;
});

test("LR19 a card number pasted into the detail is hidden on the stored Hoja and on the copy", async () => {
  const e = env();
  const res = await file(e, hoja({ detail: "Pagué con la tarjeta 4111 1111 1111 1111 y me cobraron dos veces" }));
  assert.equal(res.body.complaint.text.includes("4111 1111 1111 1111"), false);
  assert.match(res.body.complaint.text, /número oculto/);
});

test("LR20 provider details come from the worker, never the request, and unset ones print as pending", async () => {
  const e = env({ LIBRO_PROVIDER_NAME: "", LIBRO_PROVIDER_RUC: "", LIBRO_PROVIDER_ADDRESS: "" });
  const res = await file(e, { ...hoja(), provider: { name: "Otra Empresa SAC", ruc: "20131312955" } });
  assert.equal(res.body.complaint.text.includes("Otra Empresa"), false);
  assert.match(res.body.complaint.text, new RegExp(`Proveedor: ${PENDING.replace(/[[\]]/g, "\\$&")} · RUC: ${PENDING.replace(/[[\]]/g, "\\$&")}`));
});

test("LR21 the RUC check digit: real RUCs pass, one changed digit fails", () => {
  // SUNAT's own RUC and INDECOPI's, both public.
  assert.equal(isValidRuc("20131312955"), true);
  assert.equal(isValidRuc("20133840533"), true);
  assert.equal(isValidRuc("20131312954"), false);
  assert.equal(isValidRuc("20133840532"), false);
  assert.equal(isValidRuc("30131312955"), false, "no RUC starts with 30");
  assert.equal(isValidRuc("2013131295"), false);
});
