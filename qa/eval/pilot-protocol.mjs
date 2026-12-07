#!/usr/bin/env node
/**
 * Validator for the pilot protocol (docs/69-PILOT-PROTOCOL.md): reads the
 * fenced block tagged `json pilot-protocol` and checks the things a reviewer
 * of a pre-registered trial checks first.
 *
 *  primary     the primary outcome measures learning (a construct in
 *              LEARNING), at a day the schedule measures, never engagement
 *  power       a power calculation whose detectable effect follows from its
 *              own inputs (recomputed here) and whose n fits the population
 *  consent     a written consent form that exists, at the version named
 *  control     a randomised control arm with a stated rationale
 *  retest      a baseline retest before randomisation and before training
 *  retention   a follow-up after training stops, and a data-retention window
 *              within the law's deadlines (DS 016-2024-JUS art. 69.3)
 *  amendments  the block's hash equals the last amendment's: an edit after
 *              registration must say when and why
 *  references  every file the protocol names (tools, subgroup list,
 *              translation) exists
 *
 *   node qa/eval/pilot-protocol.mjs [docs/69-PILOT-PROTOCOL.md]   PASS, or the failures, exit 1
 *   node qa/eval/pilot-protocol.mjs --hash [file]                 the hash to record in an amendment
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tQuantile } from "./distributions.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const PROTOCOL_DOC = "docs/69-PILOT-PROTOCOL.md";

/** Outcome constructs that say whether someone learned to sing in tune. */
export const LEARNING = new Set([
  "pitch-accuracy",
  "pitch-accuracy-retention",
  "pitch-precision",
  "interval-accuracy",
  "singing-accuracy-rated",
  "measurement-reliability"
]);

/** Words that mark a usage measure. Usage belongs in processMeasures, never in an outcome. */
export const ENGAGEMENT =
  /\b(engagement|engaged|sessions?|minutes|streaks?|active (users|days)|daily active|DAU|MAU|retention rate|user retention|churn|completion rate|completed|NPS|satisfaction|time (in|on) (the )?app|app opens|opens|clicks?|practice days|adherence|usage)\b/i;

export const CONTROL_KINDS = new Set(["waitlist", "active", "attention-placebo", "usual-practice"]);

/** The fenced ```json <tag> block of a markdown text, parsed. */
export function extractBlock(markdown, tag = "pilot-protocol") {
  const re = new RegExp("```json " + tag + "\\n([\\s\\S]*?)\\n```");
  const m = markdown.match(re);
  if (!m) return { error: `no \`\`\`json ${tag} block` };
  try {
    return { value: JSON.parse(m[1]) };
  } catch (e) {
    return { error: `the ${tag} block is not valid JSON: ${e.message}` };
  }
}

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/** SHA-256 of the protocol without its amendments, keys sorted (so reformatting is not an edit). */
export function protocolHash(p) {
  const rest = { ...p };
  delete rest.amendments;
  return createHash("sha256").update(canonical(rest)).digest("hex");
}

/** The smallest standardised effect an ANCOVA with n per arm detects (two-sided t, df = 2n − 3). */
export function minimumDetectableEffect({ alpha, power, baselineCorrelation, nPerArmAnalysable }) {
  const n = nPerArmAnalysable;
  const df = 2 * n - 3;
  const r = baselineCorrelation;
  return (tQuantile(1 - alpha / 2, df) + tQuantile(power, df)) * Math.sqrt((2 * (1 - r * r)) / n);
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const text = (v) => typeof v === "string" && v.trim().length > 0;

function outcomeText(o) {
  return [o?.name, o?.construct, o?.instrument, o?.unit].filter(Boolean).join(" ");
}

function checkSecondary(p, fail) {
  for (const s of p.secondaryOutcomes || []) {
    if (ENGAGEMENT.test(outcomeText(s)) || !LEARNING.has(s.construct)) fail("primary", `secondary outcome "${s.name}" is not a learning measure; usage goes in processMeasures`);
  }
}

function checkPrimary(p, fail) {
  const o = p.primaryOutcome;
  if (!o || !text(o.name)) return fail("primary", "no primary outcome");
  if (!LEARNING.has(o.construct)) fail("primary", `primary construct "${o.construct}" is not a learning measure (${[...LEARNING].join(", ")})`);
  if (ENGAGEMENT.test(outcomeText(o))) fail("primary", `primary outcome "${o.name}" measures engagement; move it to processMeasures`);
  if (!text(o.unit) || !text(o.direction) || !text(o.analysis)) fail("primary", "primary outcome needs a unit, a direction and an analysis");
  if (!/baseline/i.test(o.analysis || "")) fail("primary", "primary analysis must adjust for the baseline");
  if (!(p.schedule?.pitchCheckDays || []).includes(o.timepoint)) fail("primary", `primary timepoint ${o.timepoint} is not a measured day`);
  checkSecondary(p, fail);
}

function powerRanges(w, fail) {
  if (!(w.alpha > 0 && w.alpha < 0.2) || !(w.power >= 0.5 && w.power < 1) || !(w.attrition >= 0 && w.attrition < 1)) fail("power", "alpha, power or attrition out of range");
}

function checkPower(p, fail) {
  const w = p.power;
  const need = ["alpha", "power", "baselineCorrelation", "nPerArmRandomised", "attrition", "nPerArmAnalysable", "mdesD"];
  if (!w || need.some((k) => !isNum(w[k]))) return fail("power", `power calculation missing or incomplete (needs ${need.join(", ")})`);
  powerRanges(w, fail);
  const expected = Math.floor(w.nPerArmRandomised * (1 - w.attrition) + 1e-9);
  if (w.nPerArmAnalysable !== expected) fail("power", `nPerArmAnalysable ${w.nPerArmAnalysable} does not follow from ${w.nPerArmRandomised} randomised and ${w.attrition} attrition (${expected})`);
  const d = minimumDetectableEffect(w);
  if (Math.abs(d - w.mdesD) > 0.005) fail("power", `stated detectable effect d = ${w.mdesD} but its inputs give ${d.toFixed(3)}`);
  const total = w.nPerArmRandomised * (p.arms?.length || 0);
  const [lo, hi] = p.population?.nRange || [];
  if (!(total >= lo && total <= hi)) fail("power", `${total} randomised is outside the population range ${lo}-${hi}`);
}

function checkConsent(p, fail, root) {
  const c = p.consent;
  if (!c || !text(c.form)) return fail("consent", "no consent form named");
  const file = path.join(root, c.form);
  if (!existsSync(file)) return fail("consent", `consent form ${c.form} does not exist`);
  if (c.written !== true) fail("consent", "voice recordings are sensitive data: consent must be written (DS 016-2024-JUS art. 8)");
  const header = readFileSync(file, "utf8").match(/Versi[oó]n:?\**\s*([0-9]+\.[0-9]+\.[0-9]+)/i);
  if (!header || header[1] !== c.version) fail("consent", `consent version ${c.version} does not match the form's ${header ? header[1] : "(none)"}`);
  if (!text(c.counselReview)) fail("consent", "counsel review status missing");
  if (!(p.population?.ageMin >= 18)) fail("consent", "the pilot recruits adults only (ageMin >= 18)");
}

function checkControl(p, fail) {
  const arms = p.arms || [];
  if (arms.length < 2) return fail("control", "fewer than two arms: no control");
  const controls = arms.filter((a) => a.type === "control");
  if (!controls.length) return fail("control", "no control arm");
  for (const a of controls) {
    if (!CONTROL_KINDS.has(a.control)) fail("control", `control arm "${a.id}" kind "${a.control}" is not one of ${[...CONTROL_KINDS].join(", ")}`);
    if (!text(a.rationale)) fail("control", `control arm "${a.id}" has no rationale`);
  }
  const r = p.design?.randomisation;
  if (!r || !text(r.method) || !text(r.concealment)) fail("control", "allocation must be randomised, with its concealment described");
}

function checkRetest(p, fail) {
  const s = p.schedule;
  if (!s || !Array.isArray(s.pitchCheckDays)) return fail("retest", "no schedule");
  const base = s.baselineDays || [];
  if (!isNum(s.retestDay) || !base.includes(0) || !base.includes(s.retestDay)) return fail("retest", "no baseline retest (day 0 and a retest day among the baseline days)");
  if (s.retestDay < 1 || s.retestDay > 7) fail("retest", `retest day ${s.retestDay} should be 1 to 7 days after baseline`);
  if (!(s.randomiseAfterDay >= s.retestDay)) fail("retest", "randomisation must come after the retest, or knowing the arm colours it");
  if (!(s.trainingDays?.[0] > s.retestDay)) fail("retest", "training starts before the retest");
  for (const d of base) if (!s.pitchCheckDays.includes(d)) fail("retest", `baseline day ${d} is not a check day`);
}

function checkFollowUp(p, fail) {
  const s = p.schedule || {};
  if (!isNum(s.retentionFollowUpDay)) fail("retention", "no retention follow-up day");
  else {
    if (!(s.retentionFollowUpDay >= (s.primaryDay ?? Infinity) + 7 && s.retentionFollowUpDay > s.trainingDays?.[1])) fail("retention", "the retention follow-up must come at least 7 days after the primary day, with no training in between");
    if (!s.pitchCheckDays?.includes(s.retentionFollowUpDay)) fail("retention", "the retention day is not a check day");
  }
}

function checkRetention(p, fail, root) {
  checkFollowUp(p, fail);
  const r = p.dataRetention;
  if (!r || !isNum(r.rawAudioDaysAfterStudyEnd)) return fail("retention", "no data-retention window for the recordings");
  if (!(r.rawAudioDaysAfterStudyEnd > 0 && r.rawAudioDaysAfterStudyEnd <= 730)) fail("retention", "raw audio must be deleted within 2 years of the study's end");
  if (!(r.linkKeyDaysAfterStudyEnd <= r.rawAudioDaysAfterStudyEnd)) fail("retention", "the name-to-code key must not outlive the raw audio");
  if (!(r.withdrawalDeletionWorkingDays > 0 && r.withdrawalDeletionWorkingDays <= 10)) fail("retention", "a withdrawal must be honoured within 10 working days (art. 69.3)");
  if (!text(r.datasheet) || !existsSync(path.join(root, r.datasheet))) fail("retention", "the recordings datasheet is missing");
}

function checkAmendments(p, fail) {
  const a = p.amendments;
  if (!Array.isArray(a) || !a.length) return fail("amendments", "no registration entry in amendments");
  const last = a.at(-1);
  if (!text(last.date) || !text(last.reason)) fail("amendments", "each amendment needs a date and a reason");
  const h = protocolHash(p);
  if (last.sha256 !== h) fail("amendments", `the protocol changed since its last amendment (hash ${h}); add an amendment with the date, the reason and this hash`);
}

function checkReferences(p, fail, root) {
  // A missing consent block is the consent rule's failure, not a second one here
  const named = [p.design?.randomisation?.tool, p.reliability?.tool, p.subgroups, ...(p.consent ? [p.consent.translation] : [])];
  for (const f of named) {
    if (!text(f)) fail("references", "a tool, the subgroup list or the consent translation is not named");
    else if (!existsSync(path.join(root, f))) fail("references", `${f} does not exist`);
  }
}

/** Every failed rule, as { rule, message }; empty when the protocol passes. */
export function validateProtocol(p, { root = ROOT } = {}) {
  const out = [];
  const fail = (rule, message) => {
    out.push({ rule, message });
  };
  if (!p || typeof p !== "object") return [{ rule: "parse", message: "no protocol object" }];
  checkPrimary(p, fail);
  checkPower(p, fail);
  checkConsent(p, fail, root);
  checkControl(p, fail);
  checkRetest(p, fail);
  checkRetention(p, fail, root);
  checkReferences(p, fail, root);
  checkAmendments(p, fail);
  return out;
}

/** Validate a protocol document's text. */
export function validateDocument(markdown, opts) {
  const b = extractBlock(markdown);
  if (b.error) return [{ rule: "parse", message: b.error }];
  return validateProtocol(b.value, opts);
}

function cli(args) {
  const hash = args[0] === "--hash";
  const file = path.resolve(ROOT, (hash ? args[1] : args[0]) || PROTOCOL_DOC);
  const md = readFileSync(file, "utf8");
  if (hash) {
    const b = extractBlock(md);
    console.log(b.error || protocolHash(b.value));
    return;
  }
  const errors = validateDocument(md);
  for (const e of errors) console.log(`FAIL [${e.rule}] ${e.message}`);
  console.log(errors.length ? `${errors.length} problem(s) in ${path.relative(ROOT, file)}` : `PASS ${path.relative(ROOT, file)}`);
  process.exitCode = errors.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli(process.argv.slice(2));
