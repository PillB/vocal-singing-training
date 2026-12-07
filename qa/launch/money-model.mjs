#!/usr/bin/env node
/**
 * The launch money model (docs/launch/04-MONEY-AND-COSTS.md).
 *
 *   node qa/launch/money-model.mjs            # markdown report
 *   node qa/launch/money-model.mjs --json     # the same numbers as JSON
 *   node qa/launch/money-model.mjs --fx 3.446 # another exchange rate
 *   node qa/launch/money-model.mjs --write    # refresh the tables in docs/launch/04-MONEY-AND-COSTS.md
 *
 * Option A's prices are read from js/billing-config.js by running it the way the
 * page does, and Option B, the founding offer, the cohort and the choir licence
 * from data/launch/offer.v1.json; every other input is in
 * data/launch/money-model.v1.json with its source. Nothing here copies a price,
 * so a price changed in the config moves every number below it
 * (tests/node/money-model.test.mjs plants one).
 *
 * The arithmetic is the 22 Sep 2026 model's (VOCAL-STUDIO-SETUP-AND-MONEY.md in
 * the project files), which reported break-even at 22 paying subscribers: the
 * test reproduces its published per-charge table as an outside oracle.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

/**
 * Monthly and yearly prices of Pro, from the text of js/billing-config.js.
 * @param {string} src The config file's source.
 * @returns {{monthlyPen: number, monthlyUsd: number, yearlyPen: number, yearlyUsd: number}}
 */
export function billingPrices(src) {
  const win = {};
  vm.runInNewContext(src, { window: win });
  const plans = win.VT_BILLING_CONFIG && win.VT_BILLING_CONFIG.plans;
  const plan = (id) => {
    const p = (plans || []).find((x) => x.id === id);
    if (!p) throw new Error(`js/billing-config.js has no ${id} plan; the money model cannot price Option A`);
    return p;
  };
  const m = plan("pro_monthly");
  const y = plan("pro_yearly");
  return { monthlyPen: m.pricePen, monthlyUsd: m.priceUsd, yearlyPen: y.pricePen, yearlyUsd: y.priceUsd };
}

/**
 * What one Peruvian charge in soles leaves after Mercado Pago and IGV.
 * IGV is inside the displayed price (Peruvian law), so it is price x 18/118.
 * @returns {{gross: number, fee: number, payout: number, igv: number, kept: number}} Soles.
 */
export function keptPen(price, model) {
  const mp = model.rails.mercadopago;
  const rate = model.tax.igv;
  const fee = (price * mp.pct + mp.fixedPen) * (mp.feeIgvCreditable ? 1 : 1 + rate);
  const igv = (price * rate) / (1 + rate);
  return { gross: price, fee, payout: 0, igv, kept: price - fee - igv };
}

/**
 * What one dollar charge through Creem leaves in soles: Creem's fee, then the
 * payout and conversion, then the exchange rate. An export carries no IGV.
 * @returns {{gross: number, fee: number, payout: number, igv: number, kept: number}} Soles.
 */
export function keptUsd(price, model) {
  const c = model.rails.creem;
  const fx = model.fx.penPerUsd;
  const fee = price * c.pct + c.fixedUsd;
  const payout = (price - fee) * c.payoutAndFx;
  return { gross: price * fx, fee: fee * fx, payout: payout * fx, igv: 0, kept: (price - fee - payout) * fx };
}

/**
 * Soles kept per paying subscriber per month: each plan, and the 22 Sep mix.
 * @param {{monthlyPen: number, monthlyUsd: number, yearlyPen: number, yearlyUsd: number}} prices
 */
export function monthlyKept(prices, model) {
  const { peruShare, yearlyShare } = model.mix;
  const plans = {
    peruMonthly: keptPen(prices.monthlyPen, model),
    peruYearly: keptPen(prices.yearlyPen, model),
    worldMonthly: keptUsd(prices.monthlyUsd, model),
    worldYearly: keptUsd(prices.yearlyUsd, model)
  };
  const peru = (1 - yearlyShare) * plans.peruMonthly.kept + (yearlyShare * plans.peruYearly.kept) / 12;
  const world = (1 - yearlyShare) * plans.worldMonthly.kept + (yearlyShare * plans.worldYearly.kept) / 12;
  return { plans, peru, world, blended: peruShare * peru + (1 - peruShare) * world };
}

/** One cost line in soles a month (a dollar line at the model's rate). */
const lineInPen = (line, fx) => (line.pen || 0) + (line.usd || 0) * fx;

/**
 * Fixed monthly cost once registered, in soles.
 * @param {object} model The money model.
 * @param {(item: string) => boolean} [keep] Which lines count (all by default).
 */
export function fixedMonthly(model, keep = () => true) {
  return model.fixedMonthlyRegistered.filter((l) => keep(l.item)).reduce((s, l) => s + lineInPen(l, model.fx.penPerUsd), 0);
}

/** Paying subscribers needed to cover a fixed monthly cost: whole people, rounded up. */
export function breakEven(fixed, keptPerSubscriber) {
  return keptPerSubscriber > 0 ? Math.ceil(fixed / keptPerSubscriber - 1e-9) : Infinity;
}

/**
 * The two ceilings on what one customer may cost to acquire.
 * - thirtyDay: client-financed acquisition, gross profit in the first 30 days
 *   divided by the multiple (2 = it pays for two customers); thirtyDay1x is the
 *   lenient reading, break-even within 30 days.
 * - lifetime: lifetime gross profit divided by the LTV:CAC ratio.
 * @param {number} gp30 Soles of gross profit collected in the first 30 days.
 * @param {number} lifetimeValue Soles of gross profit over the customer's life.
 */
export function acquisitionCeilings(gp30, lifetimeValue, model) {
  const a = model.acquisition;
  return { thirtyDay1x: gp30, thirtyDay: gp30 / a.cfaMultiple, lifetime: lifetimeValue / a.ltvToCac };
}

/** Teacher hours one cohort takes: the live classes, every reviewed take, and preparation. */
export function cohortTeacherHours(c) {
  const live = c.weeks * c.liveHoursPerWeek;
  const reviews = (c.learnersPerCohort * c.takesReviewedPerLearnerPerWeek * c.weeks * c.minutesPerTakeReview) / 60;
  return live + reviews + c.prepHoursPerCohort;
}

/**
 * One learner in the 4-week cohort, paid in soles through Mercado Pago. Its
 * Pro months cost nothing to serve; the teacher is the cost.
 */
export function cohortPerLearner(cohort, model) {
  const charge = keptPen(cohort.pricePen, model);
  const teacher = (cohortTeacherHours(cohort) * cohort.teacherRatePenPerHour) / cohort.learnersPerCohort;
  return { ...charge, teacher, kept: charge.kept - teacher, hours: cohortTeacherHours(cohort) };
}

/** A choir licence, paid once a year in soles; delivered as gift codes, so nothing to serve. */
export function choirLicence(licence, model) {
  const charge = keptPen(licence.pricePenPerYear, model);
  return { ...charge, perSeatMonth: licence.pricePenPerYear / licence.seats / 12 };
}

/** The three-scenario cost sheet in soles: one-off and monthly totals, and the lines that make them. */
export function costSheet(model) {
  const fx = model.fx.penPerUsd;
  const sheet = model.costSheet;
  const inPen = (it, s) => (it.currency === "USD" ? it[s] * fx : it[s]);
  return Object.fromEntries(
    sheet.scenarios.map((s) => {
      const lines = sheet.items.map((it) => ({ item: it.item, kind: it.kind, pen: inPen(it, s) }));
      const total = (kind) => lines.filter((l) => l.kind === kind).reduce((a, l) => a + l.pen, 0);
      return [s, { oneOff: total("oneOff"), monthly: total("monthly"), lines }];
    })
  );
}

/**
 * How long each scenario's one-off costs take to repay: months of surplus at a
 * number of paying subscribers (never, when the surplus is not positive), and
 * how many full cohorts would pay for them instead.
 * @param {object} costs costSheet() output.
 * @param {number} keptPerSubscriber Soles kept per subscriber per month.
 * @param {number} perCohort Soles kept from one full cohort.
 * @param {number[]} counts Subscriber counts to try.
 */
export function payback(costs, keptPerSubscriber, perCohort, counts) {
  return Object.fromEntries(
    Object.entries(costs).map(([s, c]) => {
      const months = counts.map((n) => {
        const surplus = n * keptPerSubscriber - c.monthly;
        return { subscribers: n, months: surplus > 0 ? c.oneOff / surplus : Infinity };
      });
      return [s, { months, cohorts: Math.ceil(c.oneOff / perCohort - 1e-9) }];
    })
  );
}

/**
 * Problems with the model's inputs: a line with no source, a scenario left
 * blank, an unknown currency or kind, or a price copied into the inputs (a
 * copy is how a price goes stale: prices come from the config and the offer).
 * @param {object} model The parsed money-model JSON.
 * @returns {string[]} Problems; empty when sound.
 */
export function modelErrors(model) {
  const out = [];
  const copied = JSON.stringify(model).match(/"(price\w*)"\s*:/gi);
  if (copied) out.push(`prices are read from js/billing-config.js and data/launch/offer.v1.json, never copied here: ${copied.join(", ")}`);
  for (const l of model.fixedMonthlyRegistered || []) if (!l.source) out.push(`fixed cost "${l.item}" has no source`);
  const sheet = model.costSheet || { scenarios: [], items: [] };
  for (const it of sheet.items) {
    if (!it.source) out.push(`cost line "${it.item}" has no source (write "assumption: ..." when there is none)`);
    if (!["PEN", "USD"].includes(it.currency)) out.push(`cost line "${it.item}" has currency ${it.currency}`);
    if (!["oneOff", "monthly"].includes(it.kind)) out.push(`cost line "${it.item}" has kind ${it.kind}`);
    for (const s of sheet.scenarios) if (!Number.isFinite(it[s])) out.push(`cost line "${it.item}" has no ${s} amount`);
  }
  return out;
}

/** Every price the model needs: Option A from the config text, the rest from the offer file. */
export function optionPrices(configSrc, offer) {
  return { A: billingPrices(configSrc), B: { ...offer.optionB } };
}

/** One price option, fully priced: per plan, blended, break-even three ways, and the ceilings. */
export function priceOption(prices, model) {
  const kept = monthlyKept(prices, model);
  const churn = model.churnMonthly.value;
  const fixed = fixedMonthly(model);
  const fixedLean = fixedMonthly(model, (item) => !/invoicing/i.test(item));
  return {
    prices,
    kept,
    breakEven: breakEven(fixed, kept.blended),
    breakEvenFreeInvoicing: breakEven(fixedLean, kept.blended),
    breakEvenAllPeruMonthly: breakEven(fixed, kept.plans.peruMonthly.kept),
    ceilings: {
      peruMonthly: acquisitionCeilings(kept.plans.peruMonthly.kept, kept.plans.peruMonthly.kept / churn, model),
      peruYearly: acquisitionCeilings(kept.plans.peruYearly.kept, kept.plans.peruYearly.kept / model.churnYearly.value, model)
    }
  };
}

/**
 * The whole model from the files on disk (or text handed in, for a test).
 * @param {{configSrc?: string, offer?: object, model?: object, fx?: number}} [over]
 */
export function runModel(over = {}) {
  const model = structuredClone(over.model || JSON.parse(read("data/launch/money-model.v1.json")));
  if (over.fx) model.fx.penPerUsd = over.fx;
  const offer = over.offer || JSON.parse(read("data/launch/offer.v1.json"));
  const prices = optionPrices(over.configSrc ?? read("js/billing-config.js"), offer);
  const A = priceOption(prices.A, model);
  const B = priceOption(prices.B, model);
  const cohort = cohortPerLearner(offer.cohort, model);
  const licence = choirLicence(offer.choirLicence, model);
  const costs = costSheet(model);
  return {
    fx: model.fx.penPerUsd,
    fixedMonthly: fixedMonthly(model),
    A,
    B,
    bNeedsMoreSubscribers: A.kept.blended / B.kept.blended - 1,
    cohort: { ...cohort, ceilings: acquisitionCeilings(cohort.kept, cohort.kept, model) },
    licence: { ...licence, ceilings: acquisitionCeilings(licence.kept, licence.kept, model) },
    costs,
    payback: payback(costs, B.kept.blended, cohort.kept * offer.cohort.learnersPerCohort, model.paybackSubscribers.values)
  };
}

const sol = (n) => (Number.isFinite(n) ? `S/ ${n.toFixed(2)}` : "n/a");
const pct = (n) => `${(n * 100).toFixed(0)}%`;
const amount = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** The option table: one row per option. */
function optionRows(r) {
  return ["A", "B"].map((k) => {
    const o = r[k];
    const p = o.prices;
    return `| ${k} | S/ ${amount(p.monthlyPen)} · US$ ${amount(p.monthlyUsd)} | S/ ${amount(p.yearlyPen)} · US$ ${amount(p.yearlyUsd)} | ${sol(o.kept.plans.peruMonthly.kept)} | ${sol(o.kept.blended)} | **${o.breakEven}** | ${o.breakEvenFreeInvoicing} | ${o.breakEvenAllPeruMonthly} |`;
  });
}

/** The ceilings table: what one customer may cost to win, per offer. */
function ceilingRows(r) {
  const row = (name, c) => `| ${name} | ${sol(c.thirtyDay)} | ${sol(c.thirtyDay1x)} | ${sol(c.lifetime)} |`;
  return [
    row("Option A, Peru monthly", r.A.ceilings.peruMonthly),
    row("Option B, Peru monthly (founding)", r.B.ceilings.peruMonthly),
    row("Option B, Peru yearly (founding)", r.B.ceilings.peruYearly),
    row("4-week cohort, per learner", r.cohort.ceilings),
    row("Choir licence, per choir", r.licence.ceilings)
  ];
}

/** The cost sheet as rows: each line, then the totals. */
function costRows(r) {
  const s = Object.keys(r.costs);
  const lines = r.costs[s[0]].lines.map((l, i) => `| ${l.item} | ${l.kind} | ${s.map((x) => sol(r.costs[x].lines[i].pen)).join(" | ")} |`);
  const total = (kind, label) => `| **${label}** | | ${s.map((x) => `**${sol(r.costs[x][kind])}**`).join(" | ")} |`;
  return [...lines, total("oneOff", "One-off total"), total("monthly", "Monthly total")];
}

/** The payback rows: months to repay each scenario's one-offs, and the cohorts that would pay for them. */
function paybackRows(r) {
  const s = Object.keys(r.payback);
  const months = (x, m) => {
    if (!r.costs[x].oneOff) return "nothing to repay";
    return Number.isFinite(m.months) ? `${Math.ceil(m.months)} months` : "never";
  };
  const counts = r.payback[s[0]].months.map((m, i) => `| Paid back at ${m.subscribers} founding subscribers | | ${s.map((x) => months(x, r.payback[x].months[i])).join(" | ")} |`);
  return [...counts, `| …or by full cohorts of the 4-week offer | | ${s.map((x) => r.payback[x].cohorts).join(" | ")} |`];
}

/** The report as markdown, for docs/launch/04-MONEY-AND-COSTS.md. */
export function renderMarkdown(r) {
  return [
    `Exchange rate S/ ${r.fx} per US$. Fixed cost once registered: ${sol(r.fixedMonthly)} a month.`,
    "",
    "| Option | Monthly | Yearly | Kept, Peru monthly | Kept, blended | Break-even | …with free invoicing | …all Peru monthly |",
    "|---|---|---|---|---|---|---|---|",
    ...optionRows(r),
    "",
    `Option B keeps ${pct(1 - 1 / (1 + r.bNeedsMoreSubscribers))} less per subscriber, so it needs ${pct(r.bNeedsMoreSubscribers)} more paying subscribers to earn what Option A earns.`,
    "",
    "| What one customer may cost to win | 30 days, pays for 2 | 30 days, pays for 1 | Lifetime ÷ 3 |",
    "|---|---|---|---|",
    ...ceilingRows(r),
    "",
    `Cohort: ${r.cohort.hours.toFixed(1)} teacher hours per cohort, ${sol(r.cohort.teacher)} of teacher per learner, ${sol(r.cohort.kept)} kept per learner. Choir licence: ${sol(r.licence.perSeatMonth)} per member a month, ${sol(r.licence.kept)} kept a year.`,
    "",
    "| Cost line | Kind | Lean | Base | Full |",
    "|---|---|---|---|---|",
    ...costRows(r),
    ...paybackRows(r)
  ].join("\n");
}

export const DOC = "docs/launch/04-MONEY-AND-COSTS.md";
const START = "<!-- money-model:start (node qa/launch/money-model.mjs --write) -->";
const END = "<!-- money-model:end -->";

/** The generated block of the money doc, or null when its markers are missing. */
export function docBlock(md) {
  const a = md.indexOf(START);
  const b = md.indexOf(END);
  return a < 0 || b < a ? null : md.slice(a + START.length, b).trim();
}

/** The doc with its generated block replaced by this run's tables. */
export function withBlock(md, tables) {
  if (docBlock(md) === null) throw new Error(`${DOC} has lost its ${START} / ${END} markers`);
  return md.slice(0, md.indexOf(START) + START.length) + `\n${tables}\n` + md.slice(md.indexOf(END));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--fx");
  const result = runModel(at >= 0 ? { fx: Number(args[at + 1]) } : {});
  if (args.includes("--write")) writeFileSync(path.join(ROOT, DOC), withBlock(read(DOC), renderMarkdown(result)));
  else console.log(args.includes("--json") ? JSON.stringify(result, null, 2) : renderMarkdown(result));
}
