/**
 * The Libro de Reclamaciones routes: one public route that files a Hoja, and
 * the admin routes that list, answer and re-send them.
 *
 *   POST /v1/complaints                    file a Hoja (no sign-in, ever)
 *   GET  /v1/admin/complaints              list, newest first, opened
 *   POST /v1/admin/complaints/answer       record the answer, once
 *   POST /v1/admin/complaints/copy         send the consumer's copy again
 *
 * What protects the provider, in the order a complaint meets it:
 *
 * 1. **Filing never needs an account, a purchase or a payment** (Code art.
 *    24.4; making attention conditional on a payment is a type A infraction).
 * 2. **The correlative number is assigned in the same transaction as the row**,
 *    so two Hojas filed together can neither share a number nor leave a gap: a
 *    failed insert rolls its number back. A missing number in a book is what an
 *    inspector reads as a torn-out page.
 * 3. **The copy goes to the consumer at once** (art. 4-B: "enviarse
 *    automáticamente al correo electrónico indicado por el consumidor"), and
 *    the outcome is recorded on the row — sent, failed, not configured, or no
 *    address given — so the provider can prove it, or see that it must be sent
 *    by hand. The page shows the same Hoja to print in any case.
 * 4. **The personal data is sealed** (complaints-crypto.js) and no IP address
 *    is stored: the address is used, pseudonymised per day, for rate limits only.
 *    Nothing here logs a field a consumer typed.
 * 5. **An answer is recorded once and never overwritten.** What was answered,
 *    when, and by which channel is the provider's defence in a proceeding; an
 *    answer that could be edited afterwards would be worth nothing as proof.
 * 6. **The book is kept two years from filing, counted from the later of filing
 *    and answer, plus 90 days** (art. 12; see db.js sweepTargets), then deleted,
 *    because keeping personal data longer than its purpose is a breach too.
 *
 * The limits below are generous on purpose. A refused complaint is a consumer
 * who could not use the book; the caps exist only so that no flood can spend
 * the database's daily writes, and the page shows a refused consumer their
 * whole Hoja to keep and the other ways to send it.
 */

"use strict";

import { ensureSchema, hitRateLimit, hmacSha256Hex, mintId, nowSec, peekRateLimit } from "./db.js";
import { ipBucketKey, ipKeyConfigured } from "./events.js";
import { emailConfigured, sendEmailMessage } from "./email.js";
import { clampText } from "./reports.js";
import { complaintKeys, openText, sealText } from "./complaints-crypto.js";
import { answerDueDate, isoDateMs, limaDate, limaDateTime, limaParts, weekdaysLeft } from "./complaints-time.js";
import {
  COMPLAINT_LIMITS,
  MAX_COMPLAINT_BODY_BYTES,
  dmy,
  hojaFingerprint,
  hojaText,
  providerIdentity,
  sanitizeComplaint
} from "./complaints.js";

/** Rate limits as `[limit, windowSeconds]`. */
export const COMPLAINT_LIMITS_RATE = {
  perIp: [6, 3600],
  perIpDaily: [20, 86400],
  perDeploymentDaily: [300, 86400],
  // Copies one email address receives from the filing route in a day. Anyone
  // can file with any address, so without this the book is a way to mail a
  // stranger's inbox all day under the provider's name.
  perRecipientDaily: [3, 86400]
};

/** What a copy's sending can have come to. */
export const COPY_STATUSES = new Set(["sent", "failed", "not_configured", "no_email", "limited", "pending"]);

/**
 * Whether this deployment files Hojas: a database, a valid 256-bit key to seal
 * them with, a key to pseudonymise addresses for the rate limits, and the
 * switch not turned off. Without the sealing key the route refuses rather than
 * store personal data in the clear: the page then shows the consumer the Hoja
 * to keep and where else to send it, and /v1/health says the book is off.
 * @param {Object} env Worker env bindings.
 * @param {{current: Object|null}} [keys] Keys already read.
 * @returns {boolean} Whether POST /v1/complaints stores anything.
 */
export function complaintsEnabled(env, keys) {
  const sealing = keys ? Boolean(keys.current) : Boolean(env && env.COMPLAINTS_KEY);
  return Boolean(env && env.DB) &&
    sealing &&
    ipKeyConfigured(env) &&
    String((env && env.COMPLAINTS_ENABLED) || "").trim().toLowerCase() !== "false";
}

/** `000000012-2026`: nine digits and the year, the shape Anexo I prints. */
export function complaintNumber(year, seq) {
  return `${String(seq).padStart(9, "0")}-${year}`;
}

/** Plain-text to HTML, escaped, kept as one preformatted block. */
function htmlBlock(text) {
  const escaped = String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return `<pre style="white-space:pre-wrap;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;line-height:1.5">${escaped}</pre>`;
}

/** The consumer's copy as an email. */
function copyMessage(record, to) {
  const intro = record.locale === "en"
    ? "This is your copy of the complaint you filed in our Libro de Reclamaciones (Peru's official complaints book). Keep it: the number below identifies it."
    : "Esta es la copia de la Hoja de Reclamación que registraste en nuestro Libro de Reclamaciones. Guárdala: el número de abajo la identifica.";
  const text = `${intro}\n\n${hojaText(record, "consumidor")}`;
  return {
    to,
    subject: `Hoja de Reclamación N° ${record.number}`,
    text,
    html: `<p>${intro}</p>${htmlBlock(hojaText(record, "consumidor"))}`
  };
}

/** The answer as an email. */
function answerMessage(record, to, answerText) {
  const head = `Respuesta a tu Hoja de Reclamación N° ${record.number}, presentada el ${dmy(limaDate(record.filedAt))}.`;
  const text = `${head}\n\n${answerText}\n\n${record.provider.name || ""}${record.provider.ruc ? ` · RUC ${record.provider.ruc}` : ""}`;
  return { to, subject: `Respuesta · Hoja de Reclamación N° ${record.number}`, text, html: htmlBlock(text) };
}

/**
 * Send the consumer their copy, and say what happened in a word the row keeps.
 * @param {Object} env Worker env bindings.
 * @param {Object} record The complaint.
 * @param {Object} deps `{fetchImpl, timeoutMs}`.
 * @returns {Promise<string>} One of COPY_STATUSES.
 */
async function sendCopy(env, record, deps) {
  const to = record.hoja.consumer.email;
  if (!to) {
    return "no_email";
  }
  if (!emailConfigured(env)) {
    return "not_configured";
  }
  const sent = await sendEmailMessage(env, copyMessage(record, to), deps);
  return sent.ok ? "sent" : "failed";
}

/**
 * The filing's copy, capped per recipient (COMPLAINT_LIMITS_RATE.perRecipientDaily).
 * A copy over the cap is not sent and says so ("limited"); the Hoja is filed
 * all the same, the consumer has it on screen, and the admin window can send
 * it again by hand.
 * @returns {Promise<string>} One of COPY_STATUSES.
 */
async function filingCopy(env, record, deps, at) {
  const to = record.hoja.consumer.email;
  if (to && emailConfigured(env)) {
    const key = (await hmacSha256Hex(String(env.COMPLAINTS_KEY), `copy-to:${to.toLowerCase()}`)).slice(0, 24);
    const gate = await hitRateLimit(env.DB, `lib:to:${key}`, ...COMPLAINT_LIMITS_RATE.perRecipientDaily, at);
    if (!gate.ok) {
      return "limited";
    }
  }
  return sendCopy(env, record, deps);
}

/**
 * Tell the people who answer complaints that one arrived and when it is due.
 * Number, kind and date only: nothing the consumer typed goes in it. Best
 * effort; the admin window lists the Hoja either way.
 */
async function notifyOperators(env, record, deps) {
  if (!emailConfigured(env)) {
    return;
  }
  const to = String(env.LIBRO_NOTIFY_EMAILS || env.ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 5);
  const text = [
    `Nueva Hoja de Reclamación N° ${record.number} (${record.kind || "sin marcar"}).`,
    `Responder a más tardar el ${dmy(record.dueDate)} (15 días hábiles, improrrogables).`,
    "Ábrela en la ventana de admin, sección «Libro de Reclamaciones»."
  ].join("\n");
  for (const address of to) {
    await sendEmailMessage(env, { to: address, subject: `Libro de Reclamaciones · N° ${record.number}`, text, html: htmlBlock(text) }, deps);
  }
}

/**
 * Store a Hoja with the next number of its Lima year. Counter and row are one
 * batch, which D1 runs as one transaction: two filings at once get two
 * numbers, and an insert that fails gives its number back.
 * @returns {Promise<number>} The number's sequence part.
 */
async function insertComplaint(db, row) {
  await db.batch([
    db
      .prepare(
        `INSERT INTO complaint_counters (year, last) VALUES (?1, 1)
         ON CONFLICT(year) DO UPDATE SET last = last + 1`
      )
      .bind(row.year),
    db
      .prepare(
        `INSERT INTO complaints
           (id, year, seq, created_at, filed_local, due_date, kind, item_type, minor, answer_by,
            locale, provider, sealed, content_hash, copy_status, status)
         VALUES (?1, ?2, (SELECT last FROM complaint_counters WHERE year = ?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9,
                 ?10, ?11, ?12, ?13, 'pending', 'open')`
      )
      .bind(
        row.id,
        row.year,
        row.createdAt,
        row.filedLocal,
        row.dueDate,
        row.kind || null,
        row.itemType,
        row.minor ? 1 : 0,
        row.answerBy,
        row.locale,
        JSON.stringify(row.provider),
        row.sealed,
        row.contentHash
      )
  ]);
  return Number(await db.prepare("SELECT seq FROM complaints WHERE id = ?1").bind(row.id).first("seq"));
}

/** Record how the copy went. */
async function recordCopy(db, id, status, at) {
  await db
    .prepare("UPDATE complaints SET copy_status = ?2, copy_sent_at = CASE WHEN ?2 = 'sent' THEN ?3 ELSE copy_sent_at END WHERE id = ?1")
    .bind(id, status, at)
    .run();
}

/**
 * The refusals a filing gets before its body is read, or null.
 * @returns {{status: number, reason: string}|null} Refusal.
 */
function refuseFiling(request, env, keys) {
  if (!env.DB) {
    return { status: 503, reason: "accounts_not_configured" };
  }
  if (!complaintsEnabled(env, keys)) {
    return { status: 503, reason: "complaints_disabled" };
  }
  const allowed = typeof env.SITE_ORIGIN === "string" ? env.SITE_ORIGIN.trim() : "";
  if (allowed && request.headers.get("Origin") !== allowed) {
    return { status: 403, reason: "origin_not_allowed" };
  }
  const declared = Number.parseInt(request.headers.get("content-length") || "", 10);
  if (Number.isFinite(declared) && declared > MAX_COMPLAINT_BODY_BYTES) {
    return { status: 413, reason: "body_too_large" };
  }
  return null;
}

/** The parsed body, refused over the cap whatever Content-Length said. */
async function readBody(request) {
  try {
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > MAX_COMPLAINT_BODY_BYTES) {
      return { ok: false, status: 413, reason: "body_too_large" };
    }
    return { ok: true, body: JSON.parse(new TextDecoder().decode(buffer)) };
  } catch {
    return { ok: false, status: 400, reason: "bad_request" };
  }
}

/**
 * Spend the limits in the order that keeps a refusal free: the deployment
 * ceiling is read first without writing (as reports.js does, QA-40), then the
 * per-address buckets, then the ceiling itself.
 * @returns {Promise<{reason: string, retryAfter: number}|null>} Refusal, or null.
 */
async function spendLimits(db, ipKey, at) {
  const [allLimit, allWindow] = COMPLAINT_LIMITS_RATE.perDeploymentDaily;
  const room = await peekRateLimit(db, "lib:all", allLimit, allWindow, at);
  if (!room.ok) {
    return { reason: "too_busy", retryAfter: room.retryAfter };
  }
  const buckets = [
    [`lib:ip:${ipKey}`, ...COMPLAINT_LIMITS_RATE.perIp, "rate_limited"],
    [`lib:ipd:${ipKey}`, ...COMPLAINT_LIMITS_RATE.perIpDaily, "rate_limited"],
    ["lib:all", allLimit, allWindow, "too_busy"]
  ];
  for (const [bucket, limit, window, reason] of buckets) {
    const gate = await hitRateLimit(db, bucket, limit, window, at);
    if (!gate.ok) {
      return { reason, retryAfter: gate.retryAfter };
    }
  }
  return null;
}

/** A filed Hoja as the consumer gets it back: their own words, the number, the dates and the copy. */
function filedView(record, copyStatus) {
  return {
    id: record.id,
    number: record.number,
    filedAt: record.filedAt,
    filedLocal: record.filedLocal,
    dueDate: record.dueDate,
    kind: record.kind,
    copyStatus,
    emailed: copyStatus === "sent",
    fingerprint: record.fingerprint,
    provider: record.provider,
    text: hojaText(record, "consumidor")
  };
}

/** Build the record for a sanitized body: id, time, number-to-be, provider, fingerprint. */
async function newRecord(env, parsed, at) {
  const record = {
    id: mintId("hoja", 12),
    filedAt: at,
    filedLocal: limaDateTime(at),
    year: limaParts(at).year,
    dueDate: answerDueDate(at),
    kind: parsed.kind,
    locale: parsed.locale,
    provider: providerIdentity(env),
    hoja: parsed.hoja
  };
  record.fingerprint = await hojaFingerprint(record);
  return record;
}

/**
 * POST /v1/complaints — file a Hoja.
 *
 * 200 with the number, the deadline, whether the copy was emailed, and the
 * Hoja's text to show and print. 400 lists every missing minimum field at once.
 * Every refusal has a reason the page turns into a sentence, and the page keeps
 * what was typed on screen whatever happens.
 *
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps `{json, cors, now, fetchImpl, timeoutMs}`.
 * @returns {Promise<Response>} Response.
 */
export async function handleFileComplaint(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const keys = await complaintKeys(env);
  const refusal = refuseFiling(request, env, keys);
  if (refusal) {
    return json({ ok: false, reason: refusal.reason }, refusal.status, cors);
  }
  const read = await readBody(request);
  if (!read.ok) {
    return json({ ok: false, reason: read.reason }, read.status, cors);
  }
  // Validation first: it writes nothing, so a body that would be refused does
  // not spend one of the consumer's slots.
  const parsed = sanitizeComplaint(read.body);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason, fields: parsed.fields || [] }, 400, cors);
  }
  await ensureSchema(env.DB);
  const gate = await spendLimits(env.DB, await ipBucketKey(env, request, at, "complaints"), at);
  if (gate) {
    return json({ ok: false, reason: gate.reason, retryAfter: gate.retryAfter }, 429, {
      ...cors,
      "retry-after": String(gate.retryAfter)
    });
  }
  const record = await newRecord(env, parsed, at);
  const sealed = await sealText(keys, JSON.stringify(record.hoja), record.id);
  const seq = await insertComplaint(env.DB, {
    ...record,
    createdAt: at,
    itemType: record.hoja.item.type,
    minor: record.hoja.consumer.minor,
    answerBy: record.hoja.answerBy,
    sealed,
    contentHash: record.fingerprint
  });
  record.number = complaintNumber(record.year, seq);
  const copyStatus = await filingCopy(env, record, deps, at);
  await recordCopy(env.DB, record.id, copyStatus, nowSec(deps.now));
  await notifyOperators(env, record, deps);
  // The number only: never a field the consumer typed.
  console.log("complaint filed", record.number, copyStatus);
  return json({ ok: true, complaint: filedView(record, copyStatus) }, 200, cors);
}

const COLUMNS = `id, year, seq, created_at, filed_local, due_date, kind, item_type, minor, answer_by, locale,
  provider, sealed, content_hash, copy_status, copy_sent_at, status, answer_sealed, answer_channel,
  communicated_on, answered_at, answered_by`;

/** Parse the stored provider JSON without throwing. */
function readProvider(text) {
  try {
    const parsed = JSON.parse(String(text || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The row as a record the text and fingerprint functions take, with the Hoja opened. */
async function openRow(keys, row) {
  const opened = await openText(keys, row.sealed, row.id);
  const hoja = opened.ok ? JSON.parse(opened.text) : null;
  const record = {
    id: row.id,
    number: complaintNumber(row.year, row.seq),
    filedAt: Number(row.created_at),
    filedLocal: row.filed_local,
    dueDate: row.due_date,
    kind: row.kind || "",
    locale: row.locale || "es",
    provider: readProvider(row.provider),
    hoja,
    fingerprint: row.content_hash
  };
  let integrity = opened.ok ? "ok" : `unreadable:${opened.reason}`;
  if (hoja && (await hojaFingerprint(record)) !== row.content_hash) {
    integrity = "mismatch";
  }
  return { record, integrity };
}

/** The stored answer, opened, or null. */
async function openAnswer(keys, row) {
  if (!row.answer_sealed) {
    return null;
  }
  const opened = await openText(keys, row.answer_sealed, `${row.id}:answer`);
  return {
    text: opened.ok ? opened.text : "[no se pudo abrir]",
    channel: row.answer_channel,
    communicatedOn: row.communicated_on,
    answeredAt: Number(row.answered_at),
    answeredBy: row.answered_by || null
  };
}

/**
 * A row as the admin window sees it: everything, opened, with the deadline
 * worked out against today in Lima.
 * @returns {Promise<Object>} Admin view.
 */
async function adminView(keys, row, at) {
  const { record, integrity } = await openRow(keys, row);
  const answer = await openAnswer(keys, row);
  record.answer = answer;
  const today = limaDate(at);
  const open = row.status === "open";
  return {
    id: record.id,
    number: record.number,
    filedAt: record.filedAt,
    filedLocal: record.filedLocal,
    dueDate: record.dueDate,
    daysLeft: open ? weekdaysLeft(today, record.dueDate) : null,
    overdue: open && today > record.dueDate,
    kind: record.kind,
    itemType: row.item_type,
    minor: Boolean(row.minor),
    answerBy: row.answer_by,
    locale: record.locale,
    provider: record.provider,
    hoja: record.hoja,
    fingerprint: record.fingerprint,
    integrity,
    copyStatus: row.copy_status,
    copySentAt: row.copy_sent_at === null || row.copy_sent_at === undefined ? null : Number(row.copy_sent_at),
    status: row.status,
    answer,
    text: record.hoja ? hojaText(record, "proveedor") : ""
  };
}

/** Counts the admin window leads with: open, overdue, answered. */
async function complaintCounts(db, at) {
  const today = limaDate(at);
  const row = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open,
         SUM(CASE WHEN status = 'open' AND due_date < ?1 THEN 1 ELSE 0 END) AS overdue,
         SUM(CASE WHEN status = 'answered' THEN 1 ELSE 0 END) AS answered
       FROM complaints`
    )
    .bind(today)
    .first();
  return {
    open: Number((row && row.open) || 0),
    overdue: Number((row && row.overdue) || 0),
    answered: Number((row && row.answered) || 0)
  };
}

/** The WHERE clause and bindings of a list request. */
function listFilter(url) {
  const where = [];
  const binds = [];
  const status = url.searchParams.get("status") || "open";
  if (status === "open" || status === "answered") {
    binds.push(status);
    where.push(`status = ?${binds.length}`);
  }
  const before = Number(url.searchParams.get("before"));
  const beforeId = url.searchParams.get("beforeId") || "";
  if (Number.isFinite(before) && before > 0) {
    binds.push(Math.floor(before));
    const at = binds.length;
    binds.push(beforeId);
    where.push(`(created_at < ?${at} OR (created_at = ?${at} AND id < ?${binds.length}))`);
  }
  return { where, binds };
}

/**
 * GET /v1/admin/complaints — a page of the book, newest first, opened.
 * `?status=open|answered|all`, `?before=<created_at>&beforeId=<id>` to page.
 */
async function handleAdminList(request, env, url, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get("limit")) || 50), 1), 200);
  const { where, binds } = listFilter(url);
  binds.push(limit + 1);
  const res = await env.DB
    .prepare(
      `SELECT ${COLUMNS} FROM complaints ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY created_at DESC, id DESC LIMIT ?${binds.length}`
    )
    .bind(...binds)
    .all();
  const rows = (res && res.results) || [];
  const keys = await complaintKeys(env);
  const complaints = [];
  for (const row of rows.slice(0, limit)) {
    complaints.push(await adminView(keys, row, at));
  }
  return json(
    {
      ok: true,
      complaints,
      more: rows.length > limit,
      counts: await complaintCounts(env.DB, at),
      emailConfigured: emailConfigured(env),
      today: limaDate(at)
    },
    200,
    cors
  );
}

/** The row for an admin action, or a refusal response. */
async function rowFor(env, body, deps) {
  const id = typeof (body && body.id) === "string" ? body.id : "";
  if (!/^hoja_[A-Za-z0-9_-]{8,40}$/.test(id)) {
    return { response: deps.json({ ok: false, reason: "bad_id" }, 400, deps.cors) };
  }
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM complaints WHERE id = ?1`).bind(id).first();
  if (!row) {
    return { response: deps.json({ ok: false, reason: "not_found" }, 404, deps.cors) };
  }
  return { row };
}

/**
 * When the answer was communicated: today for an email the worker sends now;
 * for any other channel the date the admin gives, which must be a real date
 * between the filing date and today.
 */
function communicatedOn(body, row, at) {
  const today = limaDate(at);
  if (body.channel === "email") {
    return { ok: true, date: today };
  }
  const given = String(body.communicatedOn || "");
  const ok = Number.isFinite(isoDateMs(given)) && given >= String(row.filed_local).slice(0, 10) && given <= today;
  return ok ? { ok: true, date: given } : { ok: false, reason: "bad_date" };
}

/** Send the answer by email for an `email` channel; null when no sending is needed or it worked. */
async function deliverAnswer(env, record, text, body, deps) {
  if (body.channel !== "email") {
    return null;
  }
  const to = record.hoja && record.hoja.consumer.email;
  if (!to) {
    return "no_email";
  }
  if (!emailConfigured(env)) {
    return "email_not_configured";
  }
  const sent = await sendEmailMessage(env, answerMessage(record, to, text), deps);
  return sent.ok ? null : "email_failed";
}

/**
 * What an answer request asks for, checked before anything is opened or sent:
 * an open Hoja, at least ten characters, a known channel and a valid date.
 * @returns {{ok: true, text: string, when: {date: string}}|{ok: false, status: number, reason: string}} Result.
 */
function answerRequest(body, row, at) {
  if (row.status !== "open") {
    return { ok: false, status: 409, reason: "already_answered" };
  }
  const text = clampText(body.answer, COMPLAINT_LIMITS.answer);
  if (text.length < 10) {
    return { ok: false, status: 400, reason: "answer_too_short" };
  }
  if (body.channel !== "email" && body.channel !== "other") {
    return { ok: false, status: 400, reason: "bad_channel" };
  }
  const when = communicatedOn(body, row, at);
  return when.ok ? { ok: true, text, when } : { ok: false, status: 400, reason: when.reason };
}

/**
 * POST /v1/admin/complaints/answer — record the answer, once.
 *
 * `{id, answer, channel: "email"|"other", communicatedOn?}`. With `email` the
 * worker sends it now and records today; nothing is stored if the send fails,
 * so the admin can try again or choose another channel. With `other` (a letter,
 * or an email sent from the provider's own mailbox) the admin states the date it
 * went out. A second answer is refused: corrections go in a new letter, and the
 * first answer stays as the proof it is.
 */
async function handleAdminAnswer(request, env, deps, admin) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const parsed = await deps.readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }
  const body = parsed.body || {};
  const found = await rowFor(env, body, deps);
  if (found.response) {
    return found.response;
  }
  const row = found.row;
  const asked = answerRequest(body, row, at);
  if (!asked.ok) {
    return json({ ok: false, reason: asked.reason }, asked.status, cors);
  }
  const { text, when } = asked;
  // Nothing goes out unless it can also be recorded: the answer is sealed under
  // the current key after it is sent, so without that key an emailed answer
  // would reach the consumer and leave no proof here. And a Hoja that does not
  // open cannot be answered by email: its address is inside it.
  const keys = await complaintKeys(env);
  if (!keys.current) {
    return json({ ok: false, reason: "complaints_disabled" }, 503, cors);
  }
  const { record } = await openRow(keys, row);
  if (!record.hoja && body.channel === "email") {
    return json({ ok: false, reason: "unreadable" }, 409, cors);
  }
  const failed = await deliverAnswer(env, record, text, body, deps);
  if (failed) {
    return json({ ok: false, reason: failed }, failed === "email_failed" ? 502 : 409, cors);
  }
  const sealed = await sealText(keys, text, `${row.id}:answer`);
  const result = await env.DB
    .prepare(
      `UPDATE complaints SET status = 'answered', answer_sealed = ?2, answer_channel = ?3, communicated_on = ?4,
         answered_at = ?5, answered_by = ?6
       WHERE id = ?1 AND status = 'open'`
    )
    .bind(row.id, sealed, body.channel, when.date, at, admin.account.id)
    .run();
  if (!(result && result.meta && result.meta.changes)) {
    return json({ ok: false, reason: "already_answered" }, 409, cors);
  }
  const fresh = await env.DB.prepare(`SELECT ${COLUMNS} FROM complaints WHERE id = ?1`).bind(row.id).first();
  return json({ ok: true, complaint: await adminView(keys, fresh, at) }, 200, cors);
}

/** POST /v1/admin/complaints/copy — send the consumer's copy again, and record how it went. */
async function handleAdminCopy(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const parsed = await deps.readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }
  const found = await rowFor(env, parsed.body || {}, deps);
  if (found.response) {
    return found.response;
  }
  const keys = await complaintKeys(env);
  const { record } = await openRow(keys, found.row);
  if (!record.hoja) {
    return json({ ok: false, reason: "unreadable" }, 409, cors);
  }
  const status = await sendCopy(env, record, deps);
  await recordCopy(env.DB, record.id, status, at);
  const fresh = await env.DB.prepare(`SELECT ${COLUMNS} FROM complaints WHERE id = ?1`).bind(record.id).first();
  return json({ ok: status === "sent", reason: status === "sent" ? undefined : status, complaint: await adminView(keys, fresh, at) }, 200, cors);
}

const ROUTES = {
  "/v1/complaints": "POST",
  "/v1/admin/complaints": "GET",
  "/v1/admin/complaints/answer": "POST",
  "/v1/admin/complaints/copy": "POST"
};

/** The admin routes, once the method is right: sign-in, database, then the handler. */
async function routeAdmin(request, env, url, path, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  if (!env.DB) {
    return json({ ok: false, reason: "accounts_not_configured" }, 503, cors);
  }
  await ensureSchema(env.DB);
  const admin = await deps.requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  if (path === "/v1/admin/complaints") {
    return handleAdminList(request, env, url, deps);
  }
  return path === "/v1/admin/complaints/answer"
    ? handleAdminAnswer(request, env, deps, admin)
    : handleAdminCopy(request, env, deps);
}

/**
 * Route the complaint paths, or return null so the caller's router carries on.
 * Runs before the account router, which claims every /v1/admin/ path.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed URL.
 * @param {string} path Normalized path.
 * @param {Object} deps `{json, cors, now, requireAdmin, readJsonBody, fetchImpl, timeoutMs}`.
 * @returns {Promise<Response|null>} Response, or null when the path is not ours.
 */
export async function routeComplaintsApi(request, env, url, path, deps) {
  const wants = ROUTES[path];
  if (!wants) {
    return null;
  }
  if (request.method !== wants) {
    return deps.json({ ok: false, reason: "method_not_allowed" }, 405, { ...deps.cors, allow: wants });
  }
  if (path === "/v1/complaints") {
    return handleFileComplaint(request, env, deps);
  }
  return routeAdmin(request, env, url, path, deps);
}
