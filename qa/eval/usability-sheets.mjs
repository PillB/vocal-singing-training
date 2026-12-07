#!/usr/bin/env node
/**
 * Checks wave 0 session sheets (docs/study/wave0-usability-protocol.md) before
 * they land in the public repository under qa/usability/<YYYY-MM-DD>/P0n.md.
 *
 * A sheet fails when: its session block is missing or still holds template
 * text; consent is not signed for boxes 1 and 7 of the current consent form
 * (or, while the protocol's consent switch is "inactive" for testing, the
 * sheet notes no spoken OK, or claims the testing exception after the switch
 * is turned on);
 * the code is not the file's name or the date not the folder's; the session
 * is dated before the protocol was registered (the protocol must come first)
 * or in the future; a field is off the subgroup list's levels; an outcome,
 * SEQ or severity is off its scale; or the text holds something that
 * identifies a person: an e-mail, a phone number, a DNI-like number or an
 * exact age.
 *
 *   node qa/eval/usability-sheets.mjs            check every sheet, then the wave 0 summary
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractBlock } from "./pilot-protocol.mjs";
import { SUBGROUP_LIST } from "./subgroups.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SHEETS_DIR = "qa/usability";
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");

export const WAVE0 = extractBlock(read("docs/study/wave0-usability-protocol.md"), "wave0-protocol").value;
export const CONSENT_VERSION = read("docs/study/consent-form.es.md").match(/Versi[oó]n:?\**\s*([0-9]+\.[0-9]+\.[0-9]+)/i)[1];
/** The protocol's consent switch: "active" needs the signed form; "inactive" (testing) accepts a spoken OK. Missing means active. */
export const CONSENT_STATUS = WAVE0.consent?.status ?? "active";

const levels = (id) => SUBGROUP_LIST.dimensions.find((d) => d.id === id).levels;

/** Things that identify a person, which a public sheet must not hold. */
export const PII = [
  ["an e-mail address", /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i],
  ["a phone number", /(\+?51[\s-]?)?\b9\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/],
  ["a DNI-like 8-digit number", /\b\d{8}\b/],
  ["an exact age", /\b(1[89]|[2-9]\d)\s*(años|anos|years? old|yrs?)\b|\b(aged?|edad:?)\s*(1[89]|[2-9]\d)\b/i]
];

const TEMPLATE = /YYYY-MM-DD|completed \| |18-24 \| |female \| |entry \| |chrome-android \| /;

/** A testing session while the form is switched off: only allowed then, and only with a spoken OK. */
function checkTestingConsent(c, fail, status) {
  if (status !== "inactive") fail("the consent form is active: this session needs it signed (boxes 1 and 7)");
  if (c.verbalOk !== true) fail("ask aloud whether they agree to take part, and note it (verbalOk: true)");
}

function checkConsent(s, fail, status) {
  const c = s.consent || {};
  if (c.status === "inactive-testing") return checkTestingConsent(c, fail, status);
  if (c.signed !== true) fail("consent is not signed");
  if (!Array.isArray(c.boxes) || !WAVE0.consentBoxes.every((b) => c.boxes.includes(b))) fail(`consent boxes ${WAVE0.consentBoxes.join(" and ")} are needed`);
  if (c.form !== `docs/study/consent-form.es.md@${CONSENT_VERSION}`) fail(`consent form must be docs/study/consent-form.es.md@${CONSENT_VERSION}`);
}

function checkPeople(s, fail) {
  if (!levels("ageBand").includes(s.ageBand)) fail(`ageBand "${s.ageBand}" is not a band of the subgroup list`);
  if (!levels("sex").includes(s.sex)) fail(`sex "${s.sex}" is not a level of the subgroup list`);
  if (!levels("phoneTier").includes(s.phone?.tier)) fail(`phone tier "${s.phone?.tier}" is not a tier of the subgroup list`);
  if (!levels("browserFamily").includes(s.phone?.browser)) fail(`browser "${s.phone?.browser}" is not a family of the subgroup list`);
}

function checkTask(id, t, fail) {
  if (!t) return fail(`${id} is missing`);
  if (!WAVE0.outcomes.includes(t.outcome)) return fail(`${id} outcome "${t.outcome}" is not one of ${WAVE0.outcomes.join(", ")}`);
  if (t.outcome === "not-attempted") return;
  if (!(Number.isInteger(t.seq) && t.seq >= 1 && t.seq <= 7)) fail(`${id} SEQ must be 1 to 7`);
  if (!(Number.isFinite(t.seconds) && t.seconds > 0)) fail(`${id} needs its time on task in seconds`);
  if (!(Number.isInteger(t.hints) && t.hints >= 0)) fail(`${id} needs its number of hints`);
  if (t.outcome === "completed" && t.hints > 0) fail(`${id} had hints, so it is completed-with-help`);
}

function checkDates(s, fileDate, today, fail) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date || "") || Number.isNaN(Date.parse(s.date))) return fail(`date "${s.date}" is not YYYY-MM-DD`);
  if (fileDate && s.date !== fileDate) fail(`date ${s.date} is not the folder's ${fileDate}`);
  if (s.date < WAVE0.registered) fail(`session dated ${s.date}, before the protocol was registered on ${WAVE0.registered}`);
  if (s.date > today) fail(`session dated ${s.date}, in the future`);
}

function scanText(text, fail) {
  for (const [what, re] of PII) if (re.test(text)) fail(`holds ${what}: a public sheet carries the code only`);
  if (TEMPLATE.test(text)) fail("template text left in the sheet");
}

/** Every problem with one sheet's text, as strings. */
export function checkSheet(text, { code, fileDate, today = new Date().toISOString().slice(0, 10), consentStatus = CONSENT_STATUS } = {}) {
  const out = [];
  const fail = (m) => {
    out.push(m);
  };
  scanText(text, fail);
  const b = extractBlock(text, "session");
  if (b.error) return [...out, b.error];
  const s = b.value;
  if (!/^P\d{2}$/.test(s.participant || "") || (code && s.participant !== code)) fail(`participant "${s.participant}" must be the code in the file name`);
  checkDates(s, fileDate, today, fail);
  checkConsent(s, fail, consentStatus);
  checkPeople(s, fail);
  for (const id of WAVE0.tasks) checkTask(id, s.tasks?.[id], fail);
  for (const p of s.problems || []) if (![1, 2, 3, 4].includes(p.severity)) fail(`problem "${p.what}" needs a severity of 1 to 4`);
  return out;
}

/** Every sheet under qa/usability: { file, code, fileDate, text }. */
export function findSheets(root = ROOT) {
  const dir = path.join(root, SHEETS_DIR);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const day of readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()) {
    for (const f of readdirSync(path.join(dir, day)).filter((n) => n.endsWith(".md")).sort()) {
      out.push({ file: path.join(SHEETS_DIR, day, f), code: f.replace(/\.md$/, ""), fileDate: day, text: readFileSync(path.join(dir, day, f), "utf8") });
    }
  }
  return out;
}

/** The wave's proof of done: 5 valid sheets (consented, or a spoken OK while the form is off), at least 2 aged 55 or over. */
export function waveSummary(sheets) {
  const ok = sheets.filter((s) => !checkSheet(s.text, s).length).map((s) => extractBlock(s.text, "session").value);
  const people = new Set(ok.map((s) => s.participant));
  const older = new Set(ok.filter((s) => s.ageBand === "55+").map((s) => s.participant));
  return { valid: ok.length, people: people.size, aged55plus: older.size, done: people.size >= WAVE0.participants && older.size >= WAVE0.minAge55Plus };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sheets = findSheets();
  let bad = 0;
  for (const s of sheets) {
    const errors = checkSheet(s.text, s);
    bad += errors.length ? 1 : 0;
    for (const e of errors) console.log(`FAIL ${s.file}: ${e}`);
  }
  const sum = waveSummary(sheets);
  console.log(`${sheets.length} sheet(s), ${sum.valid} valid; ${sum.people} people, ${sum.aged55plus} aged 55+; wave 0 ${sum.done ? "done" : "not done yet"}`);
  process.exitCode = bad ? 1 : 0;
}
