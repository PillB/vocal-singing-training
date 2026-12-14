/**
 * The pilot protocol validator (qa/eval/pilot-protocol.mjs) on the real
 * protocol, docs/69-PILOT-PROTOCOL.md, and on copies with one defect each.
 *
 * Correct behaviour: the registered protocol passes. Wrong behaviour, each a
 * way pre-registered trials go wrong: an engagement measure as the primary
 * outcome, the power calculation gone or not following from its own inputs,
 * no consent form or a non-written one, no control arm, no baseline retest
 * or one after randomisation, no retention follow-up or data-retention
 * window, and a protocol edited after registration without an amendment.
 * Each copy must fail on its own rule, and only the defect differs from the
 * passing protocol, so a validator that fails everything cannot pass this.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  extractBlock,
  validateProtocol,
  validateDocument,
  protocolHash,
  minimumDetectableEffect,
  PROTOCOL_DOC
} from "../../qa/eval/pilot-protocol.mjs";

const md = readFileSync(new URL(`../../${PROTOCOL_DOC}`, import.meta.url), "utf8");
const base = extractBlock(md).value;

/** A copy with one change, re-sealed so only the change (not the hash) can fail it. */
function variant(change, { reseal = true } = {}) {
  const p = structuredClone(base);
  change(p);
  if (reseal) p.amendments = [...p.amendments.slice(0, -1), { ...p.amendments.at(-1), sha256: protocolHash(p) }];
  return p;
}

const rulesOf = (errors) => [...new Set(errors.map((e) => e.rule))];

function failsOnlyOn(p, rule, pattern) {
  const errors = validateProtocol(p);
  assert.deepEqual(rulesOf(errors), [rule], `expected only "${rule}" to fail, got ${JSON.stringify(errors)}`);
  if (pattern) assert.ok(errors.some((e) => pattern.test(e.message)), JSON.stringify(errors));
}

test("the registered protocol passes, from its document", () => {
  assert.deepEqual(validateDocument(md), []);
  assert.equal(base.schedule.pitchCheckDays.join(","), "0,1,28,35");
  assert.ok(base.population.nRange[0] === 20 && base.population.nRange[1] === 30);
});

test("an engagement primary outcome is refused, in name or in construct", () => {
  failsOnlyOn(
    variant((p) => {
      p.primaryOutcome.name = "practice minutes per week";
    }),
    "primary",
    /engagement/
  );
  failsOnlyOn(
    variant((p) => {
      p.primaryOutcome.construct = "retention-rate";
    }),
    "primary",
    /not a learning measure/
  );
  failsOnlyOn(
    variant((p) => {
      p.secondaryOutcomes.push({ name: "sessions completed", construct: "pitch-accuracy", timepoint: 28 });
    }),
    "primary",
    /usage goes in processMeasures/
  );
  // The same words as process measures are fine: usage is measured, just never as an outcome
  assert.ok(base.processMeasures.some((m) => /practice days/.test(m)));
});

test("a primary outcome at an unmeasured day, or without baseline adjustment, is refused", () => {
  failsOnlyOn(
    variant((p) => {
      p.primaryOutcome.timepoint = 21;
    }),
    "primary",
    /not a measured day/
  );
  failsOnlyOn(
    variant((p) => {
      p.primaryOutcome.analysis = "t-test of day-28 error between arms";
    }),
    "primary",
    /baseline/
  );
});

test("a missing or inconsistent power calculation is refused", () => {
  failsOnlyOn(
    variant((p) => {
      delete p.power;
    }),
    "power",
    /missing/
  );
  failsOnlyOn(
    variant((p) => {
      p.power.mdesD = 0.5;
    }),
    "power",
    /inputs give 0\.96/
  );
  failsOnlyOn(
    variant((p) => {
      p.power.nPerArmAnalysable = 15;
    }),
    "power",
    /does not follow/
  );
  failsOnlyOn(
    variant((p) => {
      p.power.nPerArmRandomised = 20;
      p.power.nPerArmAnalysable = 17;
      p.power.mdesD = Number(minimumDetectableEffect({ ...p.power, nPerArmAnalysable: 17 }).toFixed(3));
    }),
    "power",
    /outside the population range/
  );
});

test("the detectable effect is the textbook one: d = (t.975 + t.80) x sqrt(2(1 - r^2)/n), df = 2n - 3", () => {
  // By hand from printed t tables: t.975,21 = 2.080, t.80,21 = 0.859; sqrt(2 x 0.64 / 12) = 0.3266
  const d = minimumDetectableEffect({ alpha: 0.05, power: 0.8, baselineCorrelation: 0.6, nPerArmAnalysable: 12 });
  assert.ok(Math.abs(d - (2.08 + 0.859) * 0.3266) < 0.003, String(d));
  // Ignoring the baseline (r = 0) needs a larger effect; a one-sided alpha a smaller one
  assert.ok(minimumDetectableEffect({ alpha: 0.05, power: 0.8, baselineCorrelation: 0, nPerArmAnalysable: 12 }) > d + 0.2);
});

test("a missing, non-written or mismatched consent is refused", () => {
  failsOnlyOn(
    variant((p) => {
      delete p.consent;
    }),
    "consent",
    /no consent form/
  );
  failsOnlyOn(
    variant((p) => {
      p.consent.form = "docs/study/missing-consent.md";
    }),
    "consent",
    /does not exist/
  );
  failsOnlyOn(
    variant((p) => {
      p.consent.written = false;
    }),
    "consent",
    /written/
  );
  failsOnlyOn(
    variant((p) => {
      p.consent.version = "0.9.0";
    }),
    "consent",
    /does not match/
  );
  failsOnlyOn(
    variant((p) => {
      p.population.ageMin = 14;
    }),
    "consent",
    /adults only/
  );
});

test("a missing control arm, or one without rationale or randomisation, is refused", () => {
  failsOnlyOn(
    variant((p) => {
      p.arms = p.arms.filter((a) => a.type !== "control");
      p.power.nPerArmRandomised = 30;
      p.power.nPerArmAnalysable = 25;
      p.power.mdesD = Number(minimumDetectableEffect({ ...p.power }).toFixed(3));
    }),
    "control",
    /fewer than two arms/
  );
  failsOnlyOn(
    variant((p) => {
      p.arms[1].type = "intervention";
    }),
    "control",
    /no control arm/
  );
  failsOnlyOn(
    variant((p) => {
      p.arms[1].rationale = "";
    }),
    "control",
    /rationale/
  );
  failsOnlyOn(
    variant((p) => {
      delete p.design.randomisation.concealment;
    }),
    "control",
    /randomised/
  );
});

test("a missing baseline retest, or one after randomisation, is refused", () => {
  failsOnlyOn(
    variant((p) => {
      p.schedule.baselineDays = [0];
    }),
    "retest",
    /no baseline retest/
  );
  failsOnlyOn(
    variant((p) => {
      p.schedule.randomiseAfterDay = 0;
    }),
    "retest",
    /after the retest/
  );
  failsOnlyOn(
    variant((p) => {
      p.schedule.trainingDays = [1, 28];
    }),
    "retest",
    /training starts before/
  );
});

test("a missing retention follow-up or data-retention window is refused", () => {
  failsOnlyOn(
    variant((p) => {
      delete p.schedule.retentionFollowUpDay;
    }),
    "retention",
    /no retention follow-up/
  );
  failsOnlyOn(
    variant((p) => {
      p.schedule.retentionFollowUpDay = 30;
      p.schedule.pitchCheckDays = [0, 1, 28, 30];
    }),
    "retention",
    /at least 7 days/
  );
  failsOnlyOn(
    variant((p) => {
      delete p.dataRetention;
    }),
    "retention",
    /data-retention window/
  );
  failsOnlyOn(
    variant((p) => {
      p.dataRetention.withdrawalDeletionWorkingDays = 30;
    }),
    "retention",
    /10 working days/
  );
  failsOnlyOn(
    variant((p) => {
      p.dataRetention.rawAudioDaysAfterStudyEnd = 3650;
    }),
    "retention",
    /2 years/
  );
});

test("an edit after registration without an amendment is refused; with one it passes", () => {
  const silent = variant(
    (p) => {
      p.primaryOutcome.timepoint = 35;
    },
    { reseal: false }
  );
  failsOnlyOn(silent, "amendments", /changed since its last amendment/);
  const declared = structuredClone(silent);
  declared.amendments.push({ version: "1.1.0", date: "2027-01-10", reason: "example", sha256: protocolHash(silent) });
  assert.deepEqual(validateProtocol(declared), []);
  // Reformatting is not an edit: the hash sorts keys
  const reordered = Object.fromEntries(Object.entries(base).reverse());
  assert.equal(protocolHash(reordered), protocolHash(base));
});

test("a renamed or missing tool, subgroup list or translation is refused", () => {
  failsOnlyOn(
    variant((p) => {
      p.subgroups = "data/study/report-subgroups.v2.json";
    }),
    "references",
    /does not exist/
  );
});

test("the document is what is validated: a planted engagement primary in the markdown turns it red", () => {
  const planted = md.replace('"construct": "pitch-accuracy",\n    "unit": "cents"', '"construct": "engagement",\n    "unit": "cents"');
  assert.notEqual(planted, md, "the anchor in the protocol moved");
  const errors = validateDocument(planted);
  assert.ok(errors.some((e) => e.rule === "primary"));
  assert.deepEqual(validateDocument("no block here"), [{ rule: "parse", message: "no ```json pilot-protocol block" }]);
  assert.equal(validateDocument("```json pilot-protocol\n{ not json\n```")[0].rule, "parse");
});
