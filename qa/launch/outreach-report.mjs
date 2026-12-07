#!/usr/bin/env node
/**
 * The warm-outreach tracking sheet, read against the bar committed before the
 * first message (docs/launch/03-TRACKING-SHEET.md).
 *
 *   node qa/launch/outreach-report.mjs my-log.private.csv
 *   node qa/launch/outreach-report.mjs my-log.private.csv --bar data/launch/outreach-bar.v1.json
 *
 * The log is a CSV exported from Pablo's own sheet, with the header of
 * data/launch/outreach-log.template.csv. It holds pseudonymous ids, never
 * names or numbers: the repository is public, and a cell that looks like a
 * phone number or an email address is refused. Keep the real log as
 * `*.private.csv` (ignored by git) or outside the repository.
 *
 * It refuses to report when there is no committed bar, when a message was sent
 * before the bar's date, or when git shows the bar file changing after the
 * first message: a bar moved after the replies came in is not a bar.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wilson } from "../../workers/entitlements/src/stats.js";

export const COLUMNS = ["contact_id", "segment", "channel", "sent_on", "delivered", "replied_on", "yes_at_price_on", "yes_at_lower_on", "paid_on", "declined_on", "cohort_interest", "objection", "songs"];
const DATE_COLUMNS = ["sent_on", "replied_on", "yes_at_price_on", "yes_at_lower_on", "paid_on", "declined_on"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PERSONAL = [/[^\s@]+@[^\s@]+\.[^\s@]+/, /\+?\d[\d\s().-]{7,}\d/];

/** Split one CSV line, honouring double quotes ("" is a quote inside a quoted cell). */
export function splitCsvLine(line) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (ch === "," && !quoted) {
      cells.push(cell);
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}

/**
 * Rows of the log as objects keyed by column, and the header problems.
 * @param {string} text CSV text.
 */
export function parseLog(text) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const header = lines.length ? splitCsvLine(lines[0]) : [];
  const missing = COLUMNS.filter((c) => !header.includes(c));
  const rows = lines.slice(1).map((l, i) => {
    const cells = splitCsvLine(l);
    return Object.fromEntries([["_line", i + 2], ...header.map((h, j) => [h, cells[j] ?? ""])]);
  });
  return { rows, errors: missing.map((c) => `the header has no "${c}" column (copy data/launch/outreach-log.template.csv)`) };
}

/** A real calendar day as YYYY-MM-DD: Date.parse alone takes 2026-02-30 and rolls it into March. */
const isDate = (v) => ISO_DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/**
 * Answers one person cannot give together. The lower price is asked only of
 * someone who did not say yes at the founding price, and a yes at either price
 * is not a decline.
 */
function conflictErrors(row) {
  const out = [];
  if (row.yes_at_price_on && row.yes_at_lower_on) out.push("yes_at_lower_on is for people who did not say yes at the founding price: a yes at the founding price is never asked the lower one");
  if ((row.yes_at_price_on || row.yes_at_lower_on) && row.declined_on) out.push("a contact cannot both say yes and decline: keep the later answer");
  return out;
}

/** Problems with one row's dates: format, and the funnel's order (sent, replied, yes, paid). */
function dateErrors(row) {
  const out = [];
  for (const c of DATE_COLUMNS) {
    if (row[c] && !isDate(row[c])) out.push(`${c} "${row[c]}" is not a YYYY-MM-DD date`);
  }
  if (!row.sent_on) out.push("sent_on is empty: a row is a message that was sent");
  const order = [["sent_on", "replied_on"], ["replied_on", "yes_at_price_on"], ["replied_on", "yes_at_lower_on"], ["yes_at_price_on", "paid_on"], ["sent_on", "declined_on"]];
  for (const [a, b] of order) {
    if (row[b] && !row[a]) out.push(`${b} is set but ${a} is not`);
    else if (row[a] && row[b] && row[b] < row[a]) out.push(`${b} (${row[b]}) is before ${a} (${row[a]})`);
  }
  return [...out, ...conflictErrors(row)];
}

/** Problems with one row's fixed-vocabulary cells and any cell that looks like a real person's details. */
function valueErrors(row, bar) {
  const out = [];
  if (!/^[A-Z]{1,3}\d{3}$/.test(row.contact_id)) out.push(`contact_id "${row.contact_id}" is not a pseudonymous id like A001`);
  if (!Object.hasOwn(bar.segments, row.segment)) out.push(`segment "${row.segment}" is not one of ${Object.keys(bar.segments).join(", ")}`);
  if (!bar.channels.includes(row.channel)) out.push(`channel "${row.channel}" is not one of ${bar.channels.join(", ")}`);
  if (!["yes", "no"].includes(row.delivered)) out.push(`delivered "${row.delivered}" must be yes or no`);
  if (!["", "yes", "no", "maybe"].includes(row.cohort_interest)) out.push(`cohort_interest "${row.cohort_interest}" must be yes, no, maybe or empty`);
  if (row.objection && !bar.objections.includes(row.objection)) out.push(`objection "${row.objection}" is not one of ${bar.objections.join(", ")}`);
  const personal = COLUMNS.filter((c) => !DATE_COLUMNS.includes(c) && PERSONAL.some((re) => re.test(row[c] || "")));
  if (personal.length) out.push(`${personal.join(", ")} looks like a phone number or an email: the log is pseudonymous`);
  return out;
}

/**
 * Every problem in the log, as "line N: problem".
 * @param {object[]} rows parseLog rows.
 * @param {object} bar The committed bar.
 */
export function validateRows(rows, bar) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const errs = [...valueErrors(row, bar), ...dateErrors(row)];
    if (seen.has(row.contact_id)) errs.push(`contact_id ${row.contact_id} appears twice: one row per person`);
    seen.add(row.contact_id);
    out.push(...errs.map((e) => `line ${row._line}: ${e}`));
  }
  return out;
}

/**
 * Problems with any metric's shape: which segments it counts, and columns that
 * exist. The denominator is "delivered", one column, or a list of columns (a
 * row counts when any of them is set).
 */
function shapeErrors(m) {
  const out = [];
  if (!Array.isArray(m.segments) || !m.segments.length) out.push(`${m.id}: segments must list the segments it counts`);
  if (!COLUMNS.includes(m.numerator)) out.push(`${m.id}: numerator "${m.numerator}" is not a column of the log`);
  const den = m.denominator === "delivered" ? [] : [].concat(m.denominator);
  for (const c of den) if (!COLUMNS.includes(c)) out.push(`${m.id}: denominator "${c}" is not "delivered" or a column of the log`);
  if (den.length && !den.includes(m.numerator)) out.push(`${m.id}: the numerator ${m.numerator} must be one of the denominator's columns, or the share can pass 100%`);
  return out;
}

/** Problems with one deciding metric: its threshold, its planned looks and its interval's z. */
function metricErrors(m) {
  const out = [];
  if (!(m.bar > 0 && m.bar < 1)) out.push(`${m.id}: the bar must be a share between 0 and 1`);
  const looks = Array.isArray(m.looks) ? m.looks : [];
  if (!looks.length || looks.some((n, i) => !(n > 0) || n <= (looks[i - 1] ?? 0))) out.push(`${m.id}: looks must be increasing counts, planned before sending`);
  if (!(m.z > 0)) out.push(`${m.id}: z is missing`);
  return out;
}

/** Problems with the bar itself, before any row is read. */
export function barErrors(bar) {
  if (!bar) return ["no pre-committed bar: commit data/launch/outreach-bar.v1.json before the first message"];
  const out = [];
  if (!isDate(bar.committedAt || "")) out.push("the bar has no committedAt date");
  const metrics = Array.isArray(bar.metrics) ? bar.metrics : [];
  for (const m of metrics) out.push(...shapeErrors(m));
  const deciding = metrics.filter((m) => m.decides);
  if (!deciding.length) out.push("the bar decides nothing: at least one metric needs decides: true");
  for (const m of deciding) out.push(...metricErrors(m));
  for (const k of ["segments", "channels", "objections"]) if (!bar[k]) out.push(`the bar has no ${k}`);
  return out;
}

/**
 * Was the bar committed before the first message, and left alone after it?
 * @param {object} bar The bar.
 * @param {object[]} rows The log.
 * @param {string[]|null} barCommitDates YYYY-MM-DD of every git commit that touched the bar file, or null when unknown.
 */
export function precommitErrors(bar, rows, barCommitDates) {
  const sent = rows.map((r) => r.sent_on).filter(isDate).sort();
  if (!sent.length) return [];
  const first = sent[0];
  const out = [];
  if (bar.committedAt > first) out.push(`the first message went out on ${first}, before the bar's date ${bar.committedAt}`);
  if (Array.isArray(barCommitDates) && !barCommitDates.length) out.push("the bar file has never been committed to git, so nothing shows it was fixed before the first message");
  const later = (barCommitDates || []).filter((d) => d > first);
  if (later.length) out.push(`the bar file changed in git on ${later.join(", ")}, after the first message (${first})`);
  return out;
}

/** The rows a metric counts, in the order they were sent (then by id, so ties are stable). */
function metricRows(rows, metric) {
  const inSegment = rows.filter((r) => metric.segments.includes(r.segment));
  const den = [].concat(metric.denominator);
  const base = metric.denominator === "delivered" ? inSegment.filter((r) => r.delivered === "yes") : inSegment.filter((r) => den.some((c) => r[c]));
  return base.slice().sort((a, b) => (a.sent_on === b.sent_on ? a.contact_id.localeCompare(b.contact_id) : a.sent_on < b.sent_on ? -1 : 1));
}

/**
 * The decision at the last planned look reached, using only the first `look` rows.
 * @returns {{decision: string, look: number|null, k: number|null, n: number, interval: object|null}}
 */
export function decide(sorted, metric) {
  const n = sorted.length;
  const reached = metric.looks.filter((l) => l <= n);
  if (!reached.length) return { decision: `too early: ${n} of the first look's ${metric.looks[0]}`, look: null, k: null, n, interval: null };
  const look = reached.at(-1);
  const k = sorted.slice(0, look).filter((r) => r[metric.numerator]).length;
  const interval = wilson(k, look, metric.z);
  const last = look === metric.looks.at(-1);
  let decision = last ? "rework" : "continue";
  if (interval.lo >= metric.bar) decision = "go";
  else if (interval.hi < metric.bar) decision = "stop";
  return { decision, look, k, n, interval };
}

/** Every metric: the running count with its interval, and, for a deciding one, the decision. */
export function summarize(rows, bar) {
  return bar.metrics.map((m) => {
    const sorted = metricRows(rows, m);
    const k = sorted.filter((r) => r[m.numerator]).length;
    const running = wilson(k, sorted.length, m.z || 1.959964);
    if (!m.decides) return { id: m.id, k, n: sorted.length, running };
    const verdict = decide(sorted, m);
    return { id: m.id, k, n: sorted.length, running, verdict: { ...verdict, means: meaning(verdict.decision, m) } };
  });
}

/** The songs people named, most named first (case and accents folded, so "Bésame" and "besame" count once). */
export function songTally(rows) {
  const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const counts = new Map();
  for (const r of rows) {
    for (const song of (r.songs || "").split(";").map(fold).filter(Boolean)) counts.set(song, (counts.get(song) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** How often each value of a column appears among rows that have one. */
export function tally(rows, column) {
  const counts = new Map();
  for (const r of rows) if (r[column]) counts.set(r[column], (counts.get(r[column]) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/**
 * The whole report, or the reasons there is none.
 * @param {string} csv Log text.
 * @param {object|null} bar The committed bar.
 * @param {string[]|null} barCommitDates Git dates of the bar file, or null when unknown.
 */
export function report(csv, bar, barCommitDates) {
  const early = barErrors(bar);
  if (early.length) return { ok: false, errors: early };
  const { rows, errors } = parseLog(csv);
  const all = [...errors, ...validateRows(rows, bar), ...precommitErrors(bar, rows, barCommitDates)];
  if (all.length) return { ok: false, errors: all };
  return { ok: true, precommitVerified: Array.isArray(barCommitDates), metrics: summarize(rows, bar), songs: songTally(rows), objections: tally(rows, "objection"), cohort: tally(rows, "cohort_interest") };
}

const share = (x) => (x === null || x === undefined ? "n/a" : `${(x * 100).toFixed(1)}%`);

/** What a decision means for this metric, in the bar's own words. */
export function meaning(decision, metric) {
  const text = { go: metric.go, stop: metric.stop, rework: metric.atLastLook }[decision];
  return text ? `: ${text}` : "";
}

/** The report as markdown. */
export function renderReport(r) {
  if (!r.ok) return ["Not reported. Fix these first:", ...r.errors.map((e) => `- ${e}`)].join("\n");
  const lines = [r.precommitVerified ? "Bar checked against git: committed before the first message and unchanged since." : "Bar date checked; its git history could not be read, so 'unchanged since' is unverified."];
  for (const m of r.metrics) {
    lines.push(`- ${m.id}: ${m.k} of ${m.n} (${share(m.running.rate)}, interval ${share(m.running.lo)} to ${share(m.running.hi)})`);
    if (m.verdict) lines.push(`  decision: **${m.verdict.decision}**${m.verdict.look ? ` at the look of ${m.verdict.look} (${m.verdict.k} of ${m.verdict.look}, ${share(m.verdict.interval.lo)} to ${share(m.verdict.interval.hi)})` : ""}${m.verdict.means}`);
  }
  lines.push(`- songs named: ${r.songs.slice(0, 10).map(([s, n]) => `${s} (${n})`).join(", ") || "none yet"}`);
  lines.push(`- objections: ${r.objections.map(([s, n]) => `${s} ${n}`).join(", ") || "none yet"}`);
  lines.push(`- cohort interest: ${r.cohort.map(([s, n]) => `${s} ${n}`).join(", ") || "not asked yet"}`);
  return lines.join("\n");
}

/** Dates of the git commits that touched a file, or null when git cannot say. */
export function gitDates(file) {
  try {
    const out = execFileSync("git", ["log", "--format=%cs", "--", file], { cwd: path.dirname(file), stdio: ["ignore", "pipe", "ignore"] }).toString();
    return out.split("\n").filter(Boolean);
  } catch {
    return null;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--bar");
  const barPath = path.resolve(at >= 0 ? args[at + 1] : fileURLToPath(new URL("../../data/launch/outreach-bar.v1.json", import.meta.url)));
  const log = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--bar");
  if (!log) {
    console.error("usage: node qa/launch/outreach-report.mjs <log.csv> [--bar <bar.json>]");
    process.exit(2);
  }
  const bar = existsSync(barPath) ? JSON.parse(readFileSync(barPath, "utf8")) : null;
  const r = report(readFileSync(log, "utf8"), bar, bar ? gitDates(barPath) : null);
  console.log(renderReport(r));
  process.exitCode = r.ok ? 0 : 1;
}
