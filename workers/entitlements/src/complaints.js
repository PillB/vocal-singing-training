/**
 * The Libro de Reclamaciones: what a Hoja de Reclamación holds, which fields a
 * consumer must give, and the copy the consumer is sent.
 *
 * The rules, with the norm each comes from (checked against the texts in El
 * Peruano on 2026-12-01; docs/64-LIBRO-DE-RECLAMACIONES.md has the quotes):
 *
 * - The Hoja holds at least the fields of Anexo I of DS 011-2011-PCM, as
 *   replaced by DS 101-2022-PCM: provider name, RUC and address, a correlative
 *   number, the date, the consumer's name, address, identity document, phone and
 *   email, a parent's details for a minor, the product or service and the
 *   amount, the detail, the consumer's request, and the provider's answer.
 * - **Only the legal minimum is required** (art. 5, last paragraph): name,
 *   identity document, address OR email, and the detail. A complaint without
 *   them is "no presentada"; one without anything else is still a complaint,
 *   and refusing it would be an obstacle the Code forbids (art. 24.2, 24.4).
 *   So every other field is optional here, and the page warns, never blocks.
 * - Nothing about who the consumer is may be checked against anything (no
 *   sign-in, no purchase, no RENIEC lookup): the Code's art. 24.4 forbids
 *   "cargas innecesarias", and INDECOPI has sanctioned blocking a complaint
 *   whose DNI could not be validated. The one format checked is a DNI's eight
 *   digits, because a DNI has exactly eight and the page explains it.
 * - "Reclamo" or "queja" is the consumer's choice, and may be left blank: the
 *   provider must treat as a reclamo anything that reads like one, whichever
 *   box was ticked (art. 6, as amended by DS 101-2022-PCM). The deadline is the
 *   same 15 business days for both.
 */

"use strict";

import { clampText } from "./reports.js";
import { normalizeEmail, sha256Hex } from "./db.js";
import { limaDateTime } from "./complaints-time.js";

/** The two kinds the Hoja offers; "" is a Hoja where neither box was ticked. */
export const COMPLAINT_KINDS = new Set(["reclamo", "queja"]);

/** Identity documents a consumer may give. "DNI / CE" on the Hoja; a passport is not refused. */
export const DOCUMENT_TYPES = new Set(["DNI", "CE", "PAS", "OTRO"]);

/** What the complaint is about, as the Hoja's two boxes say. */
export const ITEM_TYPES = new Set(["producto", "servicio"]);

/** How the consumer wants the answer (art. 6: "según haya sido solicitado por el consumidor"). */
export const ANSWER_CHANNELS = new Set(["email", "letter"]);

/** Currencies the amount may be in. */
export const CURRENCIES = new Set(["PEN", "USD", "EUR"]);

/** Largest body the route reads. */
export const MAX_COMPLAINT_BODY_BYTES = 32768;

/** Per-field caps, applied by clamping rather than refusing. */
export const COMPLAINT_LIMITS = {
  name: 160,
  docNumber: 20,
  address: 300,
  phone: 30,
  description: 500,
  amount: 40,
  detail: 4000,
  request: 2000,
  answer: 8000
};

/** The legends Anexo I prints at the foot of every Hoja, verbatim. */
export const HOJA_LEGENDS = [
  "RECLAMO: Disconformidad relacionada a los productos o servicios.",
  "QUEJA: Disconformidad no relacionada a los productos o servicios; o, malestar o descontento respecto a la atención al público.",
  "* La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI.",
  "* El proveedor debe dar respuesta al reclamo o queja en un plazo no mayor a quince (15) días hábiles, el cual es improrrogable."
];

/** Shown wherever a provider detail has not been configured, instead of anything invented. */
export const PENDING = "[dato pendiente]";

/**
 * The provider as this deployment names it. Read from the worker's own vars,
 * never from the request: what a Hoja says about the provider is ours to state.
 * @param {Object} env Worker env bindings.
 * @returns {{name: string, ruc: string, address: string, site: string}} Provider.
 */
export function providerIdentity(env) {
  const read = (value) => String(value || "").trim();
  return {
    name: read(env && env.LIBRO_PROVIDER_NAME),
    ruc: read(env && env.LIBRO_PROVIDER_RUC),
    address: read(env && env.LIBRO_PROVIDER_ADDRESS),
    // The shop's own address, as the page states it; the site's origin when unset.
    site: read((env && env.LIBRO_PROVIDER_SITE) || (env && env.SITE_ORIGIN))
  };
}

/**
 * Whether an 11-digit RUC carries a valid SUNAT check digit (modulo 11 over
 * the first ten digits with weights 5 4 3 2 7 6 5 4 3 2), and starts with a
 * type SUNAT issues (10 natural person, 15 and 17 other natural-person cases,
 * 20 legal entity). Used to catch a mistyped RUC in the configuration, never
 * to judge a consumer.
 * @param {unknown} value Candidate.
 * @returns {boolean} True when it is a well-formed RUC.
 */
export function isValidRuc(value) {
  const text = String(value || "");
  if (!/^(10|15|17|20)\d{9}$/.test(text)) {
    return false;
  }
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(text[i]), 0);
  const check = (11 - (sum % 11)) % 10;
  return check === Number(text[10]);
}

/** A short line of typed text: clamped, no control characters, line breaks folded to spaces. */
function line(value, max) {
  return clampText(typeof value === "string" ? value.replace(/[\r\n]+/g, " ") : value, max);
}

/** The document number with spaces and dots removed, upper-cased; "" when absent. */
function documentNumber(value) {
  return typeof value === "string" ? value.replace(/[\s.]/g, "").toUpperCase().slice(0, 40) : "";
}

/** Whether a document number fits its type: a DNI is eight digits, anything else 4 to 20 letters, digits or dashes. */
export function documentFits(type, number) {
  if (type === "DNI") {
    return /^\d{8}$/.test(number);
  }
  return /^[A-Z0-9-]{4,20}$/.test(number);
}

/** The consumer block of a body, cleaned. */
function readConsumer(raw) {
  const c = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const docType = DOCUMENT_TYPES.has(c.docType) ? c.docType : "DNI";
  return {
    name: line(c.name, COMPLAINT_LIMITS.name),
    docType,
    docNumber: documentNumber(c.docNumber),
    address: line(c.address, COMPLAINT_LIMITS.address),
    phone: line(c.phone, COMPLAINT_LIMITS.phone),
    email: normalizeEmail(c.email),
    emailGiven: typeof c.email === "string" && c.email.trim() !== "",
    minor: c.minor === true
  };
}

/** The parent's block, only for a minor; null otherwise. */
function readGuardian(raw, minor) {
  if (!minor) {
    return null;
  }
  const g = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    name: line(g.name, COMPLAINT_LIMITS.name),
    address: line(g.address, COMPLAINT_LIMITS.address),
    phone: line(g.phone, COMPLAINT_LIMITS.phone),
    email: normalizeEmail(g.email)
  };
}

/** The "bien contratado" block. */
function readItem(raw) {
  const i = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    type: ITEM_TYPES.has(i.type) ? i.type : "servicio",
    description: clampText(i.description, COMPLAINT_LIMITS.description),
    amount: line(typeof i.amount === "number" && Number.isFinite(i.amount) ? String(i.amount) : i.amount, COMPLAINT_LIMITS.amount),
    currency: CURRENCIES.has(i.currency) ? i.currency : "PEN"
  };
}

/**
 * Every reason a body falls short of the legal minimum (name, identity
 * document, address or email, detail), so the page can show them all at once
 * rather than one per round trip. Nothing outside that minimum is here.
 */
function minimumProblems(consumer, detail) {
  const problems = [];
  if (consumer.name.length < 2) {
    problems.push("missing_name");
  }
  if (!consumer.docNumber) {
    problems.push("missing_document");
  } else if (!documentFits(consumer.docType, consumer.docNumber)) {
    problems.push("bad_document");
  }
  if (consumer.emailGiven && !consumer.email) {
    problems.push("bad_email");
  } else if (!consumer.address && !consumer.email) {
    problems.push("missing_contact");
  }
  if (!detail) {
    problems.push("missing_detail");
  }
  return problems;
}

/**
 * The channel the answer goes by: the one asked for when the consumer gave
 * what it needs, otherwise the one they did give. Never a refusal: a consumer
 * who ticked "email" and typed only an address has still filed a complaint.
 */
function resolveAnswerBy(asked, consumer) {
  if (asked === "letter" && consumer.address) {
    return "letter";
  }
  if (asked === "email" && consumer.email) {
    return "email";
  }
  return consumer.email ? "email" : "letter";
}

/**
 * Turn a posted body into the Hoja we keep, or list why it is not one yet.
 *
 * @param {unknown} body Parsed request body.
 * @returns {{ok: true, hoja: Object, kind: string, locale: string}|{ok: false, reason: string, fields?: string[]}} Result.
 */
export function sanitizeComplaint(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, reason: "bad_request" };
  }
  const consumer = readConsumer(body.consumer);
  const detail = clampText(body.detail, COMPLAINT_LIMITS.detail);
  const problems = minimumProblems(consumer, detail);
  if (problems.length) {
    return { ok: false, reason: problems[0], fields: problems };
  }
  delete consumer.emailGiven;
  return {
    ok: true,
    kind: COMPLAINT_KINDS.has(body.kind) ? body.kind : "",
    locale: body.locale === "en" ? "en" : "es",
    hoja: {
      consumer,
      guardian: readGuardian(body.guardian, consumer.minor),
      item: readItem(body.item),
      detail,
      request: clampText(body.request, COMPLAINT_LIMITS.request),
      answerBy: resolveAnswerBy(body.answerBy, consumer)
    }
  };
}

/**
 * The integrity fingerprint of a Hoja as filed: SHA-256 over the row id, the
 * filing time, the provider as stated and every field, in a fixed order. It is
 * printed on the consumer's copy and kept on the row, so a stored Hoja that no
 * longer matches the copy the consumer received is detectable.
 * @param {{id: string, filedAt: number, provider: Object, hoja: Object}} record What was filed.
 * @returns {Promise<string>} Lowercase hex.
 */
export async function hojaFingerprint(record) {
  return sha256Hex(
    JSON.stringify([record.id, record.filedAt, record.provider, record.kind, record.hoja])
  );
}

/** A provider detail, or the pending marker. */
function shown(value) {
  return value ? value : PENDING;
}

/** DD/MM/YYYY from YYYY-MM-DD. */
export function dmy(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

const DOC_LABEL = { DNI: "DNI", CE: "CE", PAS: "Pasaporte", OTRO: "Otro documento" };
const KIND_LABEL = { reclamo: "Reclamo", queja: "Queja", "": "Sin marcar (se tramita como reclamo si lo es)" };
const CURRENCY_LABEL = { PEN: "S/", USD: "US$", EUR: "€" };

/** Section 1 of the Hoja. */
function consumerLines(hoja) {
  const c = hoja.consumer;
  const g = hoja.guardian;
  const guardian = g
    ? [g.name || "—", g.address && `domicilio ${g.address}`, g.phone && `tel. ${g.phone}`, g.email].filter(Boolean).join(" · ")
    : "No corresponde";
  return [
    "1. IDENTIFICACIÓN DEL CONSUMIDOR RECLAMANTE",
    `Nombre: ${c.name}`,
    `Domicilio: ${c.address || "—"}`,
    // The form's own label, then the document actually given: "DNI / CE:
    // Pasaporte AB123456" rather than a passport printed under "Pasaporte / CE".
    `DNI / CE: ${DOC_LABEL[c.docType] || "DNI"} ${c.docNumber}`,
    `Teléfono: ${c.phone || "—"}`,
    `E-mail: ${c.email || "—"}`,
    `Padre o madre (para el caso de menores de edad): ${guardian}`
  ];
}

/** Sections 2 and 3 of the Hoja. */
function claimLines(hoja, kind) {
  const i = hoja.item;
  return [
    "2. IDENTIFICACIÓN DEL BIEN CONTRATADO",
    `Producto [${i.type === "producto" ? "X" : " "}]  Servicio [${i.type === "servicio" ? "X" : " "}]`,
    `Monto reclamado: ${i.amount ? `${CURRENCY_LABEL[i.currency] || ""} ${i.amount}`.trim() : "—"}`,
    `Descripción: ${i.description || "—"}`,
    "",
    "3. DETALLE DE LA RECLAMACIÓN Y PEDIDO DEL CONSUMIDOR",
    `Reclamo [${kind === "reclamo" ? "X" : " "}]  Queja [${kind === "queja" ? "X" : " "}]  (${KIND_LABEL[kind] || KIND_LABEL[""]})`,
    `Detalle: ${hoja.detail}`,
    `Pedido: ${hoja.request || "—"}`,
    `Respuesta solicitada por: ${hoja.answerBy === "letter" ? "carta al domicilio" : "correo electrónico"}`
  ];
}

/** Section 4 of the Hoja: the provider's answer, or the space for it. */
function answerLines(answer) {
  return [
    "4. OBSERVACIONES Y ACCIONES ADOPTADAS POR EL PROVEEDOR",
    `Fecha de comunicación de la respuesta: ${answer && answer.communicatedOn ? dmy(answer.communicatedOn) : "pendiente"}`,
    answer && answer.text ? answer.text : "(pendiente)"
  ];
}

/**
 * The Hoja as text, in the order and with the labels of Anexo I. This one text
 * is what the consumer sees on screen, prints, and receives by email, so the
 * three cannot disagree.
 *
 * @param {{number: string, filedAt: number, dueDate: string, provider: Object, kind: string,
 *          hoja: Object, fingerprint: string, answer?: Object}} record The complaint.
 * @param {"consumidor"|"proveedor"|"INDECOPI"} recipient Whose copy this is.
 * @returns {string} The Hoja.
 */
export function hojaText(record, recipient) {
  const p = record.provider || {};
  const filed = limaDateTime(record.filedAt);
  return [
    "LIBRO DE RECLAMACIONES",
    `HOJA DE RECLAMACIÓN N° ${record.number}`,
    `Fecha: ${dmy(filed)} · Hora de presentación: ${filed.slice(11)} (hora de Lima, UTC-5)`,
    `Proveedor: ${shown(p.name)} · RUC: ${shown(p.ruc)}`,
    `Domicilio del establecimiento: ${shown(p.address)}`,
    `Establecimiento virtual: ${p.site || PENDING}`,
    "",
    ...consumerLines(record.hoja),
    "",
    ...claimLines(record.hoja, record.kind),
    "",
    ...answerLines(record.answer),
    "",
    `Plazo de respuesta: a más tardar el ${dmy(record.dueDate)} (15 días hábiles, improrrogables).`,
    `Huella de integridad (SHA-256): ${record.fingerprint}`,
    "",
    ...HOJA_LEGENDS,
    `Destinatario: ${recipient}`
  ].join("\n");
}
