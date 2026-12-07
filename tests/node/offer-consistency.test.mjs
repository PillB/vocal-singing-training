/**
 * The offer says one thing everywhere it is stated (docs/launch, gap 18's offer half).
 *
 * The defect: the trial length lives in four places that nothing tied
 * together. js/billing-config.js `freeTrialDays` (what the browser grants and
 * names on its buttons), workers/entitlements/src/grants.js `DEFAULT_TRIAL_DAYS`
 * and wrangler.toml `TRIAL_DAYS` (what the account worker grants), and the
 * terms and privacy pages in two languages (what the visitor was promised).
 * Setting `freeTrialDays: 14` passed every Node test on 7 Dec 2026: only the
 * asset-stamp check noticed the file had changed, and `npm run assets:bump`
 * silences that. `DEFAULT_TRIAL_DAYS = 14` was caught, but by literal 7s in
 * grants.test.mjs and router.test.mjs that a deliberate change edits along with
 * it, leaving the terms behind. The live backend already shows the cost: it
 * grants 30 days against the terms' 7 (pending-fixes report, gap 1).
 *
 * The refund window has the same shape: 14 days in each language of the
 * terms, the guarantee in data/launch/offer.v1.json, and the founding-member
 * messages in docs/launch/02-OUTREACH-ES.md that promise it to real people.
 *
 * What is checked, each read from the file that states it:
 *  - every trial length (terms es/en and description, privacy es/en, the
 *    config, the worker default, wrangler.toml) is one number;
 *  - with the trial-length experiment switched on, the terms name every arm;
 *  - every refund length (terms es/en, twice each) and the offer's guarantee
 *    are one number;
 *  - the outreach messages promise only that guarantee, only the offer's
 *    prices, ask about songs, and never promise a price "for life", a
 *    reference price never charged, an AI coach, or a result;
 *  - the founding offer cannot be marked on sale while the terms still say a
 *    renewal is charged at the price then in force.
 * A reading that finds nothing fails: a reworded heading must update this
 * test, never switch it off.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { DEFAULT_TRIAL_DAYS, TRIAL_ARMS } from "../../workers/entitlements/src/grants.js";

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

/** The Spanish and English halves of a bilingual page (the English one is `<section lang="en">`). */
export function halves(html) {
  const at = html.indexOf('<section lang="en"');
  return at < 0 ? { es: html, en: "" } : { es: html.slice(0, at), en: html.slice(at) };
}

/** Every number a pattern captures, or a problem when it captures none. */
function numbers(text, re, what, problems) {
  const found = [...text.matchAll(re)].map((m) => Number(m[1]));
  if (!found.length) problems.push(`cannot read ${what}: reword this test's pattern with the page, do not drop it`);
  return found.map((n) => ({ n, what }));
}

/** Trial and refund lengths as stated by the terms and privacy pages, each tagged with where it was read. */
export function pageDays(termsHtml, privacyHtml, problems) {
  const t = halves(termsHtml);
  const p = halves(privacyHtml);
  const trial = [
    ...numbers(t.es, /<h2>Prueba gratis de (\d+) días<\/h2>/g, "the Spanish terms' trial heading", problems),
    ...numbers(t.es, /content="[^"]*la prueba de (\d+) días/g, "the terms' description", problems),
    ...numbers(t.en, /<h2>The (\d+)-day free trial<\/h2>/g, "the English terms' trial heading", problems),
    ...numbers(p.es, /la prueba de (\d+) días/g, "the Spanish privacy page", problems),
    ...numbers(p.en, /the (\d+)-day trial/g, "the English privacy page", problems)
  ];
  const refund = [
    ...numbers(t.es, /<strong>(\d+) días<\/strong> desde un cargo/g, "the Spanish refund window", problems),
    ...numbers(t.es, /Pasados los (\d+) días de un\s+cargo/g, "the Spanish refund window's end", problems),
    ...numbers(t.en, /<strong>(\d+) days<\/strong> from a charge/g, "the English refund window", problems),
    ...numbers(t.en, /After (\d+) days that period/g, "the English refund window's end", problems)
  ];
  return { trial, refund };
}

/** `freeTrialDays` from the config, run the way the page runs it. */
export function configTrialDays(src) {
  const win = {};
  vm.runInNewContext(src, { window: win });
  return Number(win.VT_BILLING_CONFIG.freeTrialDays);
}

/** The worker's deployed trial setting and whether the length experiment is switched on. */
export function wranglerTrial(toml) {
  const days = /^TRIAL_DAYS\s*=\s*"(\d+)"/m.exec(toml);
  const flag = /^TRIAL_LEN_EXPERIMENT\s*=\s*"([^"]*)"/m.exec(toml);
  return { days: days ? Number(days[1]) : null, experimentOn: !!flag && ["1", "on", "true", "yes"].includes(flag[1].trim().toLowerCase()) };
}

/** Problems when the tagged numbers are not all one value. */
function oneValue(label, tagged) {
  const values = [...new Set(tagged.map((t) => t.n))];
  if (values.length <= 1) return [];
  return [`${label} disagree: ${tagged.map((t) => `${t.what} says ${t.n}`).join("; ")}`];
}

/** The message blocks of the outreach file: each ```text fence is one message as it is sent. */
export function messageBlocks(md) {
  return [...md.matchAll(/```text\n([\s\S]*?)```/g)].map((m) => m[1]);
}

/** Promises a message may not make, with the reason a reviewer gets. */
export const FORBIDDEN = [
  [/de por vida|para siempre|for life|forever/i, "no 'for life' or 'for ever': say the price stays while the subscription lasts (the owner's 22 Nov 2026 rule on promises about the future, docs/41)"],
  [/\bantes\s+S\/|\bantes\s+US\$|\d+\s*%\s*(de\s+)?(dscto|descuento)|% off/i, "no reference price or percentage off: no price has ever been charged, so there is no 'before' price (counsel's question 4 in docs/launch/05)"],
  [/\bIA\b|inteligencia artificial|\bAI\b/, "no AI coach: the product has none (docs/48, MK2)"],
  [/pierde el miedo|aprende a cantar en \d|garantiza(mos)? que|vas a cantar (perfecto|afinado)/i, "no promised result: the app gives feedback, not a guaranteed outcome (docs/48 section 5, AGENTS.md)"]
];

/**
 * Day counts a message states about money or the trial: a sentence that speaks
 * of a refund or a guarantee must name the refund window, and one that speaks
 * of a trial must name the trial length. Other day counts (Pro's 28-day chart)
 * are not promises about the offer.
 */
function dayProblems(block, i, refundDays, trialDays) {
  const out = [];
  for (const sentence of block.split(/(?<=[.!?])\s+|\n+/)) {
    const days = [...sentence.matchAll(/(\d+)\s+días/g)].map((m) => Number(m[1]));
    const want = /devuel|devoluci|reembols|garant/i.test(sentence) ? refundDays : /prueba/i.test(sentence) ? trialDays : null;
    for (const d of days) if (want !== null && d !== want) out.push(`message ${i + 1} names ${d} días where the offer's window is ${want}: "${sentence.trim()}"`);
  }
  return out;
}

/** Problems in the outreach messages against the offer, the terms' refund window and the trial length. */
export function outreachProblems(md, offer, refundDays, trialDays) {
  const blocks = messageBlocks(md);
  if (!blocks.length) return ["the outreach file has no ```text message blocks to check"];
  // Every amount a message may name: the founding prices, the cohort, the licence, and the teacher's hourly rate.
  const prices = new Set([offer.optionB.monthlyPen, offer.optionB.yearlyPen, offer.cohort.pricePen, offer.choirLicence.pricePenPerYear, offer.cohort.teacherRatePenPerHour]);
  const out = [];
  blocks.forEach((b, i) => {
    out.push(...dayProblems(b, i, refundDays, trialDays));
    for (const m of b.matchAll(/S\/\s?(\d+(?:\.\d+)?)/g)) if (!prices.has(Number(m[1]))) out.push(`message ${i + 1} names S/ ${m[1]}, which is not a price in data/launch/offer.v1.json`);
    for (const [re, why] of FORBIDDEN) if (re.test(b)) out.push(`message ${i + 1}: ${why}`);
  });
  const all = blocks.join("\n");
  const founding = offer.optionB.monthlyPen.toFixed(2);
  if (!all.includes(`S/ ${founding}`)) out.push(`no message states the founding price S/ ${founding}`);
  if (!new RegExp(`${refundDays}\\s+días`).test(all)) out.push(`no message states the ${refundDays}-day refund guarantee`);
  if (!/canci[oó]n/i.test(all)) out.push("no message asks which songs people want to sing");
  return out;
}

/** A founding price that never rises needs its own clause in the terms before it is sold. */
export function foundingProblems(offer, termsHtml) {
  if (offer.founding.status !== "on_sale") return [];
  const t = halves(termsHtml);
  const out = [];
  if (!/precio de fundador/i.test(t.es)) out.push("the founding offer is on sale but the Spanish terms have no 'precio de fundador' clause (they renew 'al precio vigente')");
  if (!/founding price/i.test(t.en)) out.push("the founding offer is on sale but the English terms have no 'founding price' clause (they renew 'at the price then in force')");
  return out;
}

/**
 * Every disagreement between the places the offer is stated.
 * @param {object} f Texts and values: termsHtml, privacyHtml, configSrc, defaultTrialDays, wranglerToml, trialArms, offer, outreachMd.
 * @returns {string[]} Problems; empty when consistent.
 */
export function offerProblems(f) {
  const problems = [];
  const pages = pageDays(f.termsHtml, f.privacyHtml, problems);
  const worker = wranglerTrial(f.wranglerToml);
  if (worker.days === null) problems.push("cannot read TRIAL_DAYS from wrangler.toml");
  const trial = [
    ...pages.trial,
    { n: configTrialDays(f.configSrc), what: "js/billing-config.js freeTrialDays" },
    { n: f.defaultTrialDays, what: "grants.js DEFAULT_TRIAL_DAYS" },
    ...(worker.days === null ? [] : [{ n: worker.days, what: "wrangler.toml TRIAL_DAYS" }])
  ];
  problems.push(...oneValue("trial lengths", trial));
  if (worker.experimentOn) {
    const named = new Set(pages.trial.map((t) => t.n));
    for (const arm of f.trialArms) if (!named.has(arm.days)) problems.push(`the trial-length experiment is on, so some accounts get ${arm.days} days, and the terms never say so`);
  }
  const refund = [...pages.refund, { n: f.offer.founding.guaranteeDays, what: "data/launch/offer.v1.json founding.guaranteeDays" }];
  problems.push(...oneValue("refund windows", refund));
  problems.push(...outreachProblems(f.outreachMd, f.offer, pages.refund[0]?.n, pages.trial[0]?.n));
  problems.push(...foundingProblems(f.offer, f.termsHtml));
  return problems;
}

/** Today's files, as the site and the worker ship them. */
function shipped() {
  return {
    termsHtml: read("terms.html"),
    privacyHtml: read("privacy.html"),
    configSrc: read("js/billing-config.js"),
    defaultTrialDays: DEFAULT_TRIAL_DAYS,
    wranglerToml: read("workers/entitlements/wrangler.toml"),
    trialArms: TRIAL_ARMS,
    offer: JSON.parse(read("data/launch/offer.v1.json")),
    outreachMd: read("docs/launch/02-OUTREACH-ES.md")
  };
}

/** One text edit that must apply exactly once, so a stale fixture fails instead of testing nothing. */
function swap(text, from, to) {
  assert.equal(text.split(from).length, 2, `fixture anchor occurs exactly once: ${from}`);
  return text.replace(from, to);
}

test("the shipped offer agrees with itself: one trial length, one refund window, and messages that promise only those", () => {
  assert.deepEqual(offerProblems(shipped()), []);
});

test("control: the browser's trial drifting to 14 days is caught (passes the rest of today's Node suite)", () => {
  const f = shipped();
  f.configSrc = swap(f.configSrc, "freeTrialDays: 7,", "freeTrialDays: 14,");
  const p = offerProblems(f);
  assert.equal(p.length, 1, p.join("\n"));
  assert.match(p[0], /trial lengths disagree: .*freeTrialDays says 14/);
});

test("control: the worker's default drifting to 14 days is caught even with its own unit tests updated", () => {
  const p = offerProblems({ ...shipped(), defaultTrialDays: 14 });
  assert.equal(p.length, 1, p.join("\n"));
  assert.match(p[0], /DEFAULT_TRIAL_DAYS says 14/);
});

test("control: the deployed setting and the terms drifting apart are caught in each direction", () => {
  const f = shipped();
  assert.match(offerProblems({ ...f, wranglerToml: swap(f.wranglerToml, 'TRIAL_DAYS = "7"', 'TRIAL_DAYS = "30"') }).join("\n"), /wrangler.toml TRIAL_DAYS says 30/);
  assert.match(offerProblems({ ...f, termsHtml: swap(f.termsHtml, "<h2>The 7-day free trial</h2>", "<h2>The 14-day free trial</h2>") }).join("\n"), /English terms' trial heading says 14/);
  assert.match(offerProblems({ ...f, privacyHtml: swap(f.privacyHtml, "la prueba de 7 días", "la prueba de 30 días") }).join("\n"), /Spanish privacy page says 30/);
});

test("control: switching the trial-length experiment on while the terms name one length is caught", () => {
  const f = shipped();
  const on = swap(f.wranglerToml, 'TRIAL_LEN_EXPERIMENT = "off"', 'TRIAL_LEN_EXPERIMENT = "on"');
  assert.deepEqual(offerProblems({ ...f, wranglerToml: on }), ["the trial-length experiment is on, so some accounts get 14 days, and the terms never say so"]);
});

test("control: one language's refund window, or the offer's guarantee, drifting is caught", () => {
  const f = shipped();
  const en = swap(f.termsHtml, "<strong>14 days</strong> from a charge", "<strong>30 days</strong> from a charge");
  assert.match(offerProblems({ ...f, termsHtml: en }).join("\n"), /refund windows disagree: .*English refund window says 30/);
  const offer = structuredClone(f.offer);
  offer.founding.guaranteeDays = 30;
  assert.match(offerProblems({ ...f, offer }).join("\n"), /founding.guaranteeDays says 30/);
});

test("control: a message that promises a longer guarantee, another price, a price for life or a discount is caught", () => {
  const f = shipped();
  const first = messageBlocks(f.outreachMd).find((b) => b.includes("14 días"));
  assert.ok(first, "precondition: some message states the 14-day guarantee");
  const cases = [
    [first.replace("14 días", "30 días"), /names 30 días where the offer's window is 14/],
    [`${first}\nY antes, una prueba de 30 días de Pro.`, /names 30 días where the offer's window is 7/],
    [first.replace("S/ 14.90", "S/ 9.90"), /names S\/ 9.90, which is not a price/],
    [`${first}\nEse precio es tuyo de por vida.`, /no 'for life'/],
    [`${first}\nAntes S/ 19.90, hoy S/ 14.90.`, /no reference price/],
    [`${first}\nTu coach con IA te corrige.`, /no AI coach/],
    [`${first}\nGarantizamos que vas a cantar afinado.`, /no promised result/]
  ];
  for (const [block, re] of cases) {
    assert.match(offerProblems({ ...f, outreachMd: f.outreachMd.replace(first, block) }).join("\n"), re, block.slice(-60));
  }
});

test("control: messages that drop the offer or the songs question are caught", () => {
  const md = "```text\nHola, ¿cómo estás?\n```\n";
  const p = outreachProblems(md, shipped().offer, 14, 7);
  assert.deepEqual(p, ["no message states the founding price S/ 14.90", "no message states the 14-day refund guarantee", "no message asks which songs people want to sing"]);
});

test("control: the founding offer cannot go on sale before the terms say its price does not rise", () => {
  const f = shipped();
  const offer = structuredClone(f.offer);
  offer.founding.status = "on_sale";
  assert.equal(offerProblems({ ...f, offer }).length, 2);
  const clause = f.termsHtml
    .replace("<h2>Cancelar</h2>", "<p>Precio de fundador: no sube mientras mantengas tu suscripción.</p>\n      <h2>Cancelar</h2>")
    .replace("<h2>Cancelling</h2>", "<p>Founding price: it does not rise while you stay subscribed.</p>\n        <h2>Cancelling</h2>");
  assert.deepEqual(offerProblems({ ...f, offer, termsHtml: clause }), []);
});

test("control: a reworded terms heading fails loudly instead of leaving nothing to compare", () => {
  const f = shipped();
  const p = offerProblems({ ...f, termsHtml: swap(f.termsHtml, "<h2>Prueba gratis de 7 días</h2>", "<h2>Una semana de prueba</h2>") });
  assert.deepEqual(p, ["cannot read the Spanish terms' trial heading: reword this test's pattern with the page, do not drop it"]);
});
