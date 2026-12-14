/**
 * The launch money model (qa/launch/money-model.mjs) against numbers it did
 * not compute.
 *
 * The defect it guards: break-even was a number in a September report
 * (22 paying subscribers) with no script behind it, so a price change, an
 * Option B decision or a new cost could not move it, and two documents already
 * disagreed (22 against 17 once invoicing is free, GAP-REGISTER 2026-10-28).
 *
 * The oracles are outside the code under test:
 *  - the 22 Sep 2026 report's per-charge table and break-even
 *    (VOCAL-STUDIO-SETUP-AND-MONEY.md part 2, sections 1 and 3), copied by hand;
 *  - its "how many subscribers each price needs" table (section 6), which is
 *    what a planted price must move break-even to;
 *  - the gap register's re-run with free invoicing (17);
 *  - the owner's September money workbook, sheet "Price equilibrium" (private,
 *    not in this repository): total kept a month at ten prices and four betas,
 *    copied by hand from its cells, which the price scan must reproduce;
 *  - hand arithmetic, written out beside each value, for what the report never
 *    priced (Option B, the cohort, the ceilings).
 * The prices are read from js/billing-config.js as shipped, so the planted
 * change is made to that file's text, not to a copy.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { billingPrices, breakEven, DOC, docBlock, modelErrors, renderMarkdown, runModel, totalKept } from "../../qa/launch/money-model.mjs";

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const CONFIG = read("js/billing-config.js");
const MODEL = JSON.parse(read("data/launch/money-model.v1.json"));
const close = (actual, expected, what, tol = 0.005) => assert.ok(Math.abs(actual - expected) <= tol, `${what}: ${actual} is not ${expected} (±${tol})`);

/** The config with one price changed, the way a commit would change it. */
function planted(from, to) {
  assert.equal(CONFIG.split(from).length, 2, `anchor occurs once: ${from}`);
  return CONFIG.replace(from, to);
}

test("reproduces the September report from js/billing-config.js: S/ 15.17, 96.43, 23.85 and 152.98 kept, S/ 16.03 blended, break-even 22", () => {
  const r = runModel();
  const p = r.A.kept.plans;
  close(p.peruMonthly.kept, 15.17, "Peru monthly kept");
  close(p.peruYearly.kept, 96.43, "Peru yearly kept");
  close(p.worldMonthly.kept, 23.85, "world monthly kept");
  close(p.worldYearly.kept, 152.98, "world yearly kept");
  close(p.peruMonthly.igv, 3.04, "IGV inside S/ 19.90");
  close(p.peruMonthly.fee, 1.69, "Mercado Pago's fee on S/ 19.90");
  close(r.A.kept.blended, 16.03, "blended");
  close(r.fixedMonthly, 339.83, "fixed cost once registered");
  assert.equal(r.A.breakEven, 22);
  assert.equal(r.A.breakEvenAllPeruMonthly, 23, "report section 6: S/ 19.90 needs 23 when everyone is Peruvian and monthly");
  assert.equal(r.A.breakEvenFreeInvoicing, 17, "the gap register's re-run with invoicing at S/ 0");
});

test("a price planted in js/billing-config.js moves break-even where the report's table says it goes", () => {
  // Report section 6: S/ 14.90 needs 31, S/ 12.90 needs 36 and S/ 22.90 needs 20, all Peru monthly.
  // Report section 4: S/ 14.90 keeps 11.11.
  for (const [price, allPeru, kept] of [["14.9", 31, 11.11], ["12.9", 36, 9.48], ["22.9", 20, 17.61]]) {
    const r = runModel({ configSrc: planted("pricePen: 19.9,", `pricePen: ${price},`) });
    assert.equal(r.A.breakEvenAllPeruMonthly, allPeru, `S/ ${price}`);
    close(r.A.kept.plans.peruMonthly.kept, kept, `kept at S/ ${price}`);
    assert.notEqual(r.A.breakEven, 22, `the blended break-even moves too at S/ ${price}`);
  }
  // Blended at S/ 14.90 monthly, yearly unchanged: 0.6 x (0.7 x 11.107 + 0.3 x 96.43 / 12) + 0.4 x 20.519 = 14.319;
  // 339.83 / 14.319 = 23.7, so 24.
  assert.equal(runModel({ configSrc: planted("pricePen: 19.9,", "pricePen: 14.9,") }).A.breakEven, 24);
});

test("Option B, priced from data/launch/offer.v1.json, needs 32 subscribers (hand: 339.83 / 10.70 = 31.8)", () => {
  // Peru: 14.90 keeps 11.107; 89.90 keeps 89.90 - 4.138 - 13.714 = 72.05, 6.004 a month.
  // World: 4.99 keeps (4.99 - 0.5946) x 0.97 x 3.378 = 14.40; 29.99 keeps 93.12, 7.76 a month.
  // 0.6 x (0.7 x 11.107 + 0.3 x 6.004) + 0.4 x (0.7 x 14.40 + 0.3 x 7.76) = 10.70.
  const r = runModel();
  close(r.B.kept.blended, 10.7, "Option B blended", 0.01);
  assert.equal(r.B.breakEven, 32);
  assert.equal(r.B.breakEvenAllPeruMonthly, 31);
  close(r.bNeedsMoreSubscribers, 16.025 / 10.705 - 1, "how many more subscribers B needs", 0.005);
});

test("the two acquisition ceilings, by hand: 30 days paying for two customers, and lifetime over three", () => {
  const r = runModel();
  // Option A Peru monthly: 15.17 / 2 = 7.585; 15.17 / 0.08 churn / 3 = 63.21.
  close(r.A.ceilings.peruMonthly.thirtyDay, 7.585, "A 30-day ceiling");
  close(r.A.ceilings.peruMonthly.thirtyDay1x, 15.17, "A 30-day ceiling at 1x");
  close(r.A.ceilings.peruMonthly.lifetime, 63.21, "A lifetime ceiling", 0.01);
  // Option B Peru yearly is paid up front: 72.05 / 2 = 36.02 in 30 days; 72.05 / 0.72 yearly churn / 3 = 33.36.
  close(r.B.ceilings.peruYearly.thirtyDay, 36.02, "B yearly 30-day ceiling", 0.01);
  close(r.B.ceilings.peruYearly.lifetime, 33.36, "B yearly lifetime ceiling", 0.01);
});

test("the cohort, by hand: 12.67 teacher hours, S/ 101.33 of teacher and S/ 99.99 kept per learner", () => {
  // Hours: 4 weeks x 1 h live + 10 learners x 2 takes x 4 weeks x 5 min / 60 + 2 h prep = 4 + 6.667 + 2 = 12.667.
  // Per learner: 12.667 x S/ 80 / 10 = 101.33. Kept: 249 - 249 x 18/118 (37.98) - (249 x 0.0349 + 1) (9.69) - 101.33 = 99.99.
  const c = runModel().cohort;
  close(c.hours, 12.667, "teacher hours");
  close(c.teacher, 101.33, "teacher per learner");
  close(c.kept, 99.99, "kept per learner");
  close(c.ceilings.thirtyDay, 50, "cohort 30-day ceiling", 0.01);
  const r = runModel();
  assert.equal(r.foundingOption, "A", "the founding price is Option A since the owner's decision of 2026-12-07");
  assert.ok(c.ceilings.thirtyDay > 6 * r.A.ceilings.peruMonthly.thirtyDay, "the point of the cohort: it can pay several times more to win a customer than a founding subscription");
});

test("the price scan reproduces the September workbook's Price equilibrium cells, and its best price walks down as beta rises", () => {
  const r = runModel();
  const cell = (price, beta) => r.scan.rows.find((x) => x.price === price).total[r.betas.indexOf(beta)];
  // Hand-copied from the workbook (Price equilibrium, rows 6 to 15, columns E, G, I, K).
  for (const [price, beta, want] of [[9.9, 0.8, 987.621], [14.9, 2, 1668.857], [16.9, 1.6, 1580.331], [19.9, 1.2, 1516.990], [22.9, 0.8, 1548.404], [27.9, 2, 424.695], [30.9, 2, 0], [34.9, 1.6, 0]]) {
    close(cell(price, beta), want, `S/ ${price} at beta ${beta}`, 0.01);
  }
  assert.deepEqual(r.scan.best, [22.9, 19.9, 16.9, 14.9], "the workbook's 'Best price' row");
});

test("S/ 14.90 beats S/ 19.90 only above beta 1.46 (straight line) or elasticity 1.08 (curve), and only if over 26.8% of its buyers are new", () => {
  const r = runModel();
  // Line: (15.1699 / 11.1071 - 1) x 19.9 / 5 = 0.36578 x 3.98 = 1.4558. Curve: ln(15.1699 / 11.1071) / ln(19.9 / 14.9) = 0.31175 / 0.28937 = 1.0773.
  close(r.breakEvenBeta, 1.4558, "beta threshold", 0.001);
  close(r.breakEvenElasticity, 1.0773, "elasticity threshold", 0.001);
  close(r.stepDownShare, 0.2678, "share of S/ 14.90 buyers who must be new", 0.0001);
  // Control: the threshold is where the scan's own totals cross, not a number that merely looks right.
  for (const [beta, cheaperWins] of [[r.breakEvenBeta - 0.01, false], [r.breakEvenBeta + 0.01, true]]) {
    assert.equal(totalKept(14.9, 19.9, beta, MODEL) > totalKept(19.9, 19.9, beta, MODEL), cheaperWins, `beta ${beta.toFixed(3)}`);
  }
  // Control: with no demand curve, at the threshold share the two prices keep the same money: 100 buyers at S/ 19.90, 100 / (1 - share) at S/ 14.90.
  close((100 / (1 - r.stepDownShare)) * 11.1071086, 100 * 15.1698968, "equal money at the step-down share", 0.01);
});

test("the cost sheet: three scenarios, every line sourced, totals rising from lean to full", () => {
  assert.deepEqual(modelErrors(MODEL), []);
  const { costs } = runModel();
  assert.deepEqual(Object.keys(costs), ["lean", "base", "full"]);
  assert.equal(costs.lean.oneOff, 0, "lean spends nothing up front");
  assert.ok(costs.lean.oneOff < costs.base.oneOff && costs.base.oneOff < costs.full.oneOff, "one-off totals rise");
  assert.ok(costs.lean.monthly <= costs.base.monthly && costs.base.monthly <= costs.full.monthly, "monthly totals rise");
  // Base monthly: 5 x 3.378 + 0.87 x 3.378 + 250 + 0 = 269.83, the September fixed cost without paid invoicing.
  close(costs.base.monthly, 269.83, "base monthly");
});

test("control: a cost line with no source, a blank scenario or a copied price is refused", () => {
  const bad = structuredClone(MODEL);
  delete bad.costSheet.items[0].source;
  delete bad.costSheet.items[1].full;
  bad.fx.pricePen = 19.9;
  assert.deepEqual(modelErrors(bad), [
    'prices are read from js/billing-config.js and data/launch/offer.v1.json, never copied here: "pricePen":',
    'cost line "Cloudflare Workers Paid" has no source (write "assumption: ..." when there is none)',
    'cost line "Domain" has no full amount'
  ]);
});

test("control: break-even rounds up to whole people, and a plan that keeps nothing never breaks even", () => {
  assert.equal(breakEven(339.83, 16.03), 22, "21.2 people is 22");
  assert.equal(breakEven(320, 16), 20, "exactly 20 stays 20");
  assert.equal(breakEven(100, 0), Infinity);
  assert.throws(() => billingPrices("(function (g) { g.VT_BILLING_CONFIG = { plans: [] }; })(window);"), /no pro_monthly plan/);
});

test("the money doc shows what the model computes today (refresh with node qa/launch/money-model.mjs --write)", () => {
  const md = read(DOC);
  assert.equal(docBlock(md), renderMarkdown(runModel()));
  const stale = md.replace("| **22** |", "| **21** |");
  assert.notEqual(stale, md, "precondition: the doc states break-even 22");
  assert.notEqual(docBlock(stale), renderMarkdown(runModel()), "control: a hand-edited number no longer matches");
});
