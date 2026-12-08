/**
 * Wave 0 session sheets (qa/eval/usability-sheets.mjs): every sheet committed
 * under qa/usability/ passes, and the checker refuses the sheets that must
 * never land in a public repository.
 *
 * Correct: a filled, consented, coded sheet dated on or after the protocol's
 * registration. Wrong, each its own copy: unsigned consent, a box missing,
 * an old consent version, a name-like contact (phone, e-mail, DNI), an exact
 * age, a session dated before the protocol existed, the template left
 * unfilled, an outcome off the scale, a hinted task scored as unassisted.
 * Then the wave summary: done only with 5 people, 2 of them 55 or over.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkSheet, findSheets, waveSummary, WAVE0, CONSENT_VERSION, CONSENT_STATUS } from "../../qa/eval/usability-sheets.mjs";

const template = readFileSync(new URL("../../docs/study/wave0-session-sheet.md", import.meta.url), "utf8");
const consentFormEs = readFileSync(new URL("../../docs/study/consent-form.es.md", import.meta.url), "utf8");

function filled(over = {}) {
  const s = {
    participant: "P03",
    date: "2026-12-12",
    protocol: "docs/study/wave0-usability-protocol.md@1.0.0",
    consent: { form: `docs/study/consent-form.es.md@${CONSENT_VERSION}`, boxes: [1, 7], signed: true },
    ageBand: "55+",
    sex: "female",
    phone: { tier: "entry", os: "Android 13", browser: "chrome-android", browserVersion: "131" },
    appCommit: "1421c88",
    answerKey: { T3: "too short", T4: "7 days" },
    tasks: {
      T1: { outcome: "completed", seconds: 95, hints: 0, seq: 6 },
      T2: { outcome: "completed-with-help", seconds: 240, hints: 1, seq: 2 },
      T3: { outcome: "failed", seconds: 120, hints: 1, seq: 3, participantAnswer: "no sé" },
      T4: { outcome: "not-attempted" }
    },
    problems: [{ task: "T2", severity: 4, what: "did not find the site settings", where: "browser menu" }],
    safety: { voiceDiscomfort: false, stoppedEarly: false },
    ...over
  };
  return `# P03\n\n\`\`\`json session\n${JSON.stringify(s, null, 2)}\n\`\`\`\n\nNotes: looked for a padlock first.\n`;
}

const opts = { code: "P03", fileDate: "2026-12-12", today: "2026-12-20" };
const errs = (text, o = opts) => checkSheet(text, o).join(" | ");

test("every sheet already in qa/usability passes", () => {
  for (const s of findSheets()) assert.deepEqual(checkSheet(s.text, s), [], s.file);
});

test("a filled, consented, coded sheet passes", () => {
  assert.deepEqual(checkSheet(filled(), opts), []);
});

test("the blank template is refused as unfilled", () => {
  assert.match(errs(template, { ...opts, consentStatus: "inactive" }), /template text left/);
  assert.match(errs(template, { ...opts, consentStatus: "inactive" }), /ask aloud/);
  assert.match(errs(template, { ...opts, consentStatus: "active" }), /consent form is active/);
});

test("while the consent form is switched off for testing, a spoken OK is enough; never after it is switched on", () => {
  const testing = (verbalOk) => filled({ consent: { status: "inactive-testing", verbalOk } });
  assert.deepEqual(checkSheet(testing(true), { ...opts, consentStatus: "inactive" }), []);
  assert.match(errs(testing(false), { ...opts, consentStatus: "inactive" }), /ask aloud/);
  assert.match(errs(filled({ consent: { status: "inactive-testing" } }), { ...opts, consentStatus: "inactive" }), /ask aloud/);
  // Once the switch is on, the testing exception is refused even with a spoken OK
  assert.match(errs(testing(true), { ...opts, consentStatus: "active" }), /consent form is active/);
  // A signed form is always fine, and an unsigned one never is, whatever the switch says
  assert.deepEqual(checkSheet(filled(), { ...opts, consentStatus: "inactive" }), []);
  assert.match(errs(filled({ consent: { form: `docs/study/consent-form.es.md@${CONSENT_VERSION}`, boxes: [1, 7], signed: false } }), { ...opts, consentStatus: "inactive" }), /not signed/);
});

test("the protocol's consent switch and the form's status line say the same thing", () => {
  assert.ok(["active", "inactive"].includes(CONSENT_STATUS), CONSENT_STATUS);
  const formSaysInactive = /\*\*Estado:[^*]*\binactivo\b/i.test(consentFormEs);
  assert.equal(formSaysInactive, CONSENT_STATUS === "inactive", `protocol says ${CONSENT_STATUS}, the form ${formSaysInactive ? "says inactive" : "does not"}`);
});

test("consent must be signed, for boxes 1 and 7, on the current form", () => {
  assert.match(errs(filled({ consent: { form: `docs/study/consent-form.es.md@${CONSENT_VERSION}`, boxes: [1, 7], signed: false } })), /not signed/);
  assert.match(errs(filled({ consent: { form: `docs/study/consent-form.es.md@${CONSENT_VERSION}`, boxes: [1], signed: true } })), /boxes 1 and 7/);
  assert.match(errs(filled({ consent: { form: "docs/study/consent-form.es.md@0.1.0", boxes: [1, 7], signed: true } })), /consent form must be/);
});

test("anything that identifies a person is refused", () => {
  const base = filled();
  assert.match(errs(base.replace("Notes:", "Contact maria.p@gmail.com. Notes:")), /e-mail/);
  assert.match(errs(base.replace("Notes:", "Llamar al 987 654 321. Notes:")), /phone number/);
  assert.match(errs(base.replace("Notes:", "+51 912345678 Notes:")), /phone number/);
  assert.match(errs(base.replace("Notes:", "DNI 45678912. Notes:")), /DNI-like/);
  assert.match(errs(base.replace("Notes:", "Tiene 67 años. Notes:")), /exact age/);
  assert.match(errs(base.replace("Notes:", "aged 58. Notes:")), /exact age/);
  // The age band itself, times and the browser version are fine
  assert.deepEqual(checkSheet(base.replace("Notes:", "55+ band, 240 s, Chrome 131.0.6778.135. Notes:"), opts), []);
});

test("a session dated before the protocol was registered, or in the future, is refused", () => {
  assert.equal(WAVE0.registered, "2026-12-07");
  assert.match(errs(filled({ date: "2026-12-01" }), { ...opts, fileDate: "2026-12-01" }), /before the protocol was registered/);
  assert.match(errs(filled({ date: "2027-01-05" }), { ...opts, fileDate: "2027-01-05" }), /in the future/);
  assert.match(errs(filled(), { ...opts, fileDate: "2026-12-13" }), /not the folder's/);
  assert.match(errs(filled({ participant: "Maria" })), /must be the code/);
});

test("outcomes, SEQ and severities stay on their scales", () => {
  const s = JSON.parse(filled().match(/```json session\n([\s\S]*?)\n```/)[1]);
  const t = (patch) => filled({ tasks: { ...s.tasks, ...patch } });
  assert.match(errs(t({ T1: { outcome: "ok", seconds: 9, hints: 0, seq: 6 } })), /T1 outcome "ok"/);
  assert.match(errs(t({ T1: { outcome: "completed", seconds: 9, hints: 0, seq: 9 } })), /SEQ must be 1 to 7/);
  assert.match(errs(t({ T1: { outcome: "completed", seconds: 9, hints: 2, seq: 5 } })), /completed-with-help/);
  assert.match(errs(t({ T1: { outcome: "completed", seconds: 0, hints: 0, seq: 5 } })), /time on task/);
  assert.match(errs(filled({ problems: [{ task: "T1", severity: 5, what: "x" }] })), /severity of 1 to 4/);
  assert.match(errs(filled({ ageBand: "60-64" })), /ageBand/);
});

test("wave 0 is done only with 5 consented people, at least 2 aged 55 or over", () => {
  const sheet = (code, ageBand) => ({ code, fileDate: "2026-12-12", today: "2026-12-20", text: filled({ participant: code, ageBand }).replace("# P03", `# ${code}`) });
  const four = ["P01", "P02", "P03", "P04"].map((c, i) => sheet(c, i < 2 ? "55+" : "25-39"));
  assert.equal(waveSummary(four).done, false);
  const fiveYoung = [...["P01", "P02", "P03", "P04", "P05"].map((c, i) => sheet(c, i < 1 ? "55+" : "25-39"))];
  assert.equal(waveSummary(fiveYoung).done, false, "only one aged 55+");
  const five = [...four, sheet("P05", "40-54")];
  const sum = waveSummary(five);
  assert.equal(sum.done, true);
  assert.equal(sum.aged55plus, 2);
  // An invalid sheet does not count
  const broken = [...four, { ...sheet("P05", "40-54"), text: sheet("P05", "40-54").text.replace('"signed": true', '"signed": false') }];
  assert.equal(waveSummary(broken).done, false);
});
