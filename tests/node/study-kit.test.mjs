/**
 * The study kit's documents agree with each other on the numbers that bind
 * people: the consent form (signed, Spanish), its English reference, the
 * recordings datasheet and the pilot protocol.
 *
 * Wrong behaviour this catches: the protocol promising 365 days while the form
 * says 2 years; a consent box added to one language only; a deletion deadline
 * longer than the law's 10 working days (DS 016-2024-JUS art. 69.3); a form
 * missing one of the ten items art. 6.1 requires; a placeholder that has no
 * line in the fill-in table (so it would be printed as "[[…]]").
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractBlock, PROTOCOL_DOC } from "../../qa/eval/pilot-protocol.mjs";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const es = read("docs/study/consent-form.es.md");
const en = read("docs/study/consent-form.en.md");
const datasheetMd = read("docs/study/datasheet-voice-recordings.md");
const sheet = extractBlock(datasheetMd, "datasheet").value;
const protocol = extractBlock(read(PROTOCOL_DOC)).value;

const version = (t) => t.match(/Versi[oó]n:?\**\s*([0-9]+\.[0-9]+\.[0-9]+)/i)?.[1];
/** The numbered boxes of section 13: "- [ ] **n.**". */
const boxes = (t) => [...t.matchAll(/(?:^|\s)- \[ \] \*\*(\d+)\.\*\*/g)].map((m) => Number(m[1]));
const sections = (t) => [...t.matchAll(/(?:^|\s)## (\d+)\. /g)].map((m) => Number(m[1]));

function versionProblems(esText, enText, proto, ds) {
  const out = [];
  if (version(esText) !== proto.consent.version) out.push(`Spanish form version ${version(esText)} is not the protocol's ${proto.consent.version}`);
  if (version(enText) !== version(esText)) out.push("the English reference is at another version");
  if (boxes(esText).join() !== boxes(enText).join()) out.push(`boxes differ: es ${boxes(esText)} vs en ${boxes(enText)}`);
  if (boxes(esText).length !== ds.consentBoxes) out.push(`the datasheet lists ${ds.consentBoxes} boxes, the form ${boxes(esText).length}`);
  if (sections(esText).join() !== sections(enText).join()) out.push("sections differ between languages");
  return out;
}

function numberProblems(esText, enText, proto, ds) {
  const out = [];
  const r = proto.dataRetention;
  if (!esText.includes(`${r.rawAudioDaysAfterStudyEnd} días después del fin del estudio`)) out.push(`the form does not say ${r.rawAudioDaysAfterStudyEnd} días`);
  if (!enText.includes(`${r.rawAudioDaysAfterStudyEnd} days after the study ends`)) out.push(`the English reference does not say ${r.rawAudioDaysAfterStudyEnd} days`);
  const years = r.optionalEvaluationKeepDays / 365;
  if (!esText.includes(`hasta ${years} años`) || !enText.includes(`up to ${years} years`)) out.push(`the optional keep is not ${years} years in both languages`);
  const wd = r.withdrawalDeletionWorkingDays;
  if (!esText.includes(`dentro de ${wd} días hábiles`) || !enText.includes(`within ${wd} working days`)) out.push(`withdrawal deletion is not ${wd} working days in both languages`);
  for (const k of ["rawAudioDaysAfterStudyEnd", "linkKeyDaysAfterStudyEnd", "optionalEvaluationKeepDays", "withdrawalDeletionWorkingDays"]) {
    if (ds[k] !== r[k]) out.push(`datasheet ${k} = ${ds[k]}, protocol ${r[k]}`);
  }
  if (ds.ageMin !== proto.population.ageMin || !esText.includes(`${proto.population.ageMin} años o más`)) out.push("the minimum age differs");
  return out;
}

/**
 * Pure checks, so each can be shown to fail on a planted text.
 * @returns {string[]} problems
 */
export function consentProblems(esRaw, enRaw, proto, ds) {
  // Line breaks in the markdown are not part of the wording
  const esText = esRaw.replace(/\s+/g, " ");
  const enText = enRaw.replace(/\s+/g, " ");
  return [...versionProblems(esText, enText, proto, ds), ...numberProblems(esText, enText, proto, ds)];
}

/** Art. 6.1 of DS 016-2024-JUS lists ten things the person must be told; the form tags each. */
export function missingArt61(esText) {
  // "(art. 6.1.4 y 6.1.9)" tags two items
  const tagged = new Set([...esText.matchAll(/\b6\.1\.(\d+)\b/g)].map((m) => Number(m[1])));
  return Array.from({ length: 10 }, (_, i) => i + 1).filter((n) => !tagged.has(n));
}

/** Placeholders used in the form that the fill-in table does not list. */
export function unlistedPlaceholders(esText) {
  const [body, table] = esText.split("### Para completar antes de imprimir");
  if (!table) return ["no fill-in table"];
  const used = [...new Set([...body.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]))].filter((p) => p !== "…");
  // A table entry ending in "…" stands for every placeholder that starts with it
  const listed = [...table.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]);
  return used.filter((p) => !listed.some((l) => l === p || (l.endsWith("…") && p.startsWith(l.slice(0, -1)))));
}

test("the consent form, its translation, the datasheet and the protocol agree", () => {
  assert.deepEqual(consentProblems(es, en, protocol, sheet), []);
  assert.deepEqual(boxes(es), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(protocol.consent.form, "docs/study/consent-form.es.md");
});

test("a drifted number in any one document is caught", () => {
  const p = structuredClone(protocol);
  p.dataRetention.rawAudioDaysAfterStudyEnd = 730;
  assert.match(consentProblems(es, en, p, sheet).join(), /730/);
  assert.match(consentProblems(es, en, protocol, { ...sheet, optionalEvaluationKeepDays: 1460 }).join(), /optionalEvaluationKeepDays/);
  assert.match(consentProblems(es.replace("dentro de 10 días hábiles", "dentro de 30 días hábiles"), en, protocol, sheet).join(), /10 working days/);
  assert.match(consentProblems(es, en.replace(/^- \[ \] \*\*7\.\*\*.*$/m, ""), protocol, sheet).join(), /boxes differ/);
  assert.match(consentProblems(es.replace("18 años o más", "14 años o más"), en, protocol, sheet).join(), /minimum age/);
});

test("the form tells each of the ten things DS 016-2024-JUS art. 6.1 requires", () => {
  assert.deepEqual(missingArt61(es), []);
  assert.deepEqual(missingArt61(es.replace("(art. 6.1.7)", "")), [7]);
});

test("written consent for sensitive data (art. 8), the 48-hour breach notice (art. 34) and the abroad rule (art. 21.2) are in the form", () => {
  assert.match(es, /\(art\. 8\)/);
  assert.match(es, /48 horas \(art\. 34\)/);
  assert.match(es, /art\. 21\.2/);
  assert.match(es, /\*\*Por defecto, no\.\*\*/, "data stay in Peru by default");
  assert.match(es, /Nunca grabamos a menores de edad/, "the bystander rule names children");
  assert.match(es, /no se graba audio ni la pantalla/i, "Part A records nothing");
});

test("nobody signs unread or rushed: both versions offer reading aloud and time to take it home", () => {
  const flat = (t) => t.replace(/\s+/g, " ");
  assert.match(flat(es), /se lo leemos en voz alta, y puede llevárselo a casa y firmarlo otro día/);
  assert.match(flat(en), /we will read it aloud to you, and you can take it home and sign it another day/);
  assert.match(flat(read("docs/study/wave0-usability-protocol.md")), /Print the form at 14 pt or larger/);
});

test("every placeholder in the form has a line in the fill-in table", () => {
  assert.deepEqual(unlistedPlaceholders(es), []);
  assert.deepEqual(unlistedPlaceholders(es.replace("[[N]] meses", "[[NUEVO MARCADOR]] meses")), ["NUEVO MARCADOR"]);
});
