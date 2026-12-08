/**
 * The warm-outreach tracking sheet (qa/launch/outreach-report.mjs) reads the
 * log only against a bar committed before the first message.
 *
 * The defects it guards:
 *  - no bar, or a bar written after the replies came in: the outcome picks
 *    the goal, and "10 of 100 said yes" can be called a success or a failure
 *    at will;
 *  - peeking: deciding whenever the numbers look good. Decisions are taken
 *    only at the planned looks (100 and 200 delivered), on the first 100 or
 *    200 messages in the order sent, with a 97.5% Wilson interval each;
 *  - personal data in a public repository: a phone number, an email or a
 *    name in the log;
 *  - a price check that cannot move the price, or that moves it on noise:
 *    S/ 14.90 replaces S/ 19.90 only when the share of yeses that came only at
 *    S/ 14.90 is above the share the money model says it must beat, which is
 *    recomputed here from js/billing-config.js rather than trusted.
 *
 * The decision boundaries were computed outside this code, in Python's
 * standard library, from the Wilson formula with z = 2.2414 (two-sided 97.5%):
 *   look 100: 10 yes gives [0.0508, 0.1875] (go), 9 gives [0.0440, 0.1752]
 *             (continue), 0 gives [0, 0.0478] (stop);
 *   look 200: 17 yes gives a lower bound of 0.0503 (go), 16 gives 0.0466
 *             (rework), 3 gives an upper bound of 0.0493 (stop), 4 gives
 *             0.0566 (rework).
 * The price check, bar 0.2678, same z, looks at 10 and 20 yes answers:
 *   look 10:  6 yes only at the lower price gives [0.2813, 0.8518] (go),
 *             5 gives [0.2109, 0.7891] (continue), 0 gives [0, 0.3344]
 *             (continue: ten answers can never show the cut loses);
 *   look 20:  10 gives [0.2760, 0.7240] (go), 9 gives a lower bound of 0.2369
 *             (rework, which keeps S/ 19.90), 1 gives an upper bound of 0.2734
 *             (rework), 0 gives [0, 0.2008] (stop, keep S/ 19.90).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { barErrors, COLUMNS, parseLog, renderReport, report, songTally } from "../../qa/launch/outreach-report.mjs";
import { runModel } from "../../qa/launch/money-model.mjs";

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const BAR = JSON.parse(read("data/launch/outreach-bar.v1.json"));
const HEADER = COLUMNS.join(",");

/** A log row with sensible defaults: delivered, sent the day after the bar, no reply. */
function row(over = {}) {
  const r = { contact_id: "A001", segment: "A", channel: "whatsapp", sent_on: "2026-12-08", delivered: "yes", replied_on: "", yes_at_price_on: "", yes_at_lower_on: "", paid_on: "", declined_on: "", cohort_interest: "", objection: "", songs: "", ...over };
  return COLUMNS.map((c) => (/[,"]/.test(r[c]) ? `"${r[c].replace(/"/g, '""')}"` : r[c])).join(",");
}

/** `n` delivered A-segment messages, the first `yes` of which said yes at the price. */
function log(n, yes, extra = []) {
  const rows = Array.from({ length: n }, (_, i) => {
    const said = i < yes ? { replied_on: "2026-12-09", yes_at_price_on: "2026-12-09" } : {};
    return row({ contact_id: `A${String(i + 1).padStart(3, "0")}`, sent_on: i < 100 ? "2026-12-08" : "2026-12-15", ...said });
  });
  return [HEADER, ...rows, ...extra].join("\n");
}

const verdict = (r, id = "yes_at_price") => r.metrics.find((m) => m.id === id).verdict;

/** A log of people who answered: `atPrice` said yes at the founding price, `onlyLower` only at the lower one, `neither` to both. */
function answers(atPrice, onlyLower, neither = 0) {
  const kinds = [...Array(onlyLower).fill("lower"), ...Array(atPrice).fill("price"), ...Array(neither).fill("no")];
  const rows = kinds.map((kind, i) => {
    const said = { price: { yes_at_price_on: "2026-12-09" }, lower: { yes_at_lower_on: "2026-12-10", objection: "price" }, no: { declined_on: "2026-12-10" } }[kind];
    return row({ contact_id: `A${String(i + 1).padStart(3, "0")}`, replied_on: "2026-12-09", ...said });
  });
  return [HEADER, ...rows].join("\n");
}

/** The problem when the price check's bar is not the money model's step-down share. */
function priceBarProblems(bar, configSrc) {
  const want = runModel(configSrc ? { configSrc } : {}).stepDownShare;
  const got = bar.metrics.find((m) => m.id === "lower_price_share").bar;
  return Math.abs(got - want) < 5e-5 ? [] : [`the price check's bar ${got} is not the money model's step-down share ${want.toFixed(4)}: commit a new bar for a new price, never edit this one after sending`];
}

test("the shipped bar is complete and the template has every column", () => {
  assert.deepEqual(barErrors(BAR), []);
  assert.deepEqual(parseLog(read("data/launch/outreach-log.template.csv")).errors, []);
});

test("without a pre-committed bar there is no report", () => {
  const r = report(log(100, 10), null, ["2026-12-07"]);
  assert.deepEqual(r, { ok: false, errors: ["no pre-committed bar: commit data/launch/outreach-bar.v1.json before the first message"] });
});

test("control: a bar with no threshold, no looks or no date is not a bar", () => {
  const bad = structuredClone(BAR);
  delete bad.metrics[0].bar;
  bad.metrics[0].looks = [200, 100];
  delete bad.committedAt;
  assert.deepEqual(barErrors(bad), ["the bar has no committedAt date", "yes_at_price: the bar must be a share between 0 and 1", "yes_at_price: looks must be increasing counts, planned before sending"]);
  const shapeless = structuredClone(BAR);
  delete shapeless.metrics.find((m) => m.id === "replied").segments;
  shapeless.metrics[0].numerator = "said_yes";
  shapeless.metrics.find((m) => m.id === "lower_price_share").denominator = ["yes_at_price_on", "said_maybe"];
  assert.deepEqual(barErrors(shapeless), [
    'yes_at_price: numerator "said_yes" is not a column of the log',
    'lower_price_share: denominator "said_maybe" is not "delivered" or a column of the log',
    "lower_price_share: the numerator yes_at_lower_on must be one of the denominator's columns, or the share can pass 100%",
    "replied: segments must list the segments it counts"
  ]);
});

test("a bar dated, or changed in git, after the first message is refused; one never committed is refused", () => {
  const late = { ...BAR, committedAt: "2026-12-10" };
  assert.match(report(log(5, 1), late, ["2026-12-10"]).errors.join("\n"), /first message went out on 2026-12-08, before the bar's date 2026-12-10/);
  assert.match(report(log(5, 1), BAR, ["2026-12-07", "2026-12-12"]).errors.join("\n"), /changed in git on 2026-12-12, after the first message \(2026-12-08\)/);
  assert.match(report(log(5, 1), BAR, []).errors.join("\n"), /never been committed to git/);
  const unknown = report(log(5, 1), BAR, null);
  assert.equal(unknown.ok, true);
  assert.equal(unknown.precommitVerified, false, "with no git history the report says the bar's stability is unverified");
});

test("look 100: 10 yes is go, 9 is continue, 0 is stop, at the Python-computed interval", () => {
  const go = report(log(100, 10), BAR, ["2026-12-07"]);
  assert.equal(verdict(go).decision, "go");
  assert.ok(Math.abs(verdict(go).interval.lo - 0.0508) < 1e-4 && Math.abs(verdict(go).interval.hi - 0.1875) < 1e-4, JSON.stringify(verdict(go).interval));
  assert.equal(verdict(report(log(100, 9), BAR, ["2026-12-07"])).decision, "continue");
  assert.equal(verdict(report(log(100, 0), BAR, ["2026-12-07"])).decision, "stop");
  assert.match(verdict(report(log(99, 50), BAR, ["2026-12-07"])).decision, /too early: 99 of the first look's 100/);
});

test("look 200: 17 yes is go, 16 is rework, 4 is rework, 3 is stop", () => {
  for (const [yes, want] of [[17, "go"], [16, "rework"], [4, "rework"], [3, "stop"]]) {
    assert.equal(verdict(report(log(200, yes), BAR, ["2026-12-07"])).decision, want, `${yes} of 200`);
  }
});

test("control: messages sent after a look do not move its decision (no peeking)", () => {
  // 9 of the first 100 is continue; 30 later messages that all said yes would make 39 of 130 a go if counted.
  const later = Array.from({ length: 30 }, (_, i) => row({ contact_id: `B${String(i + 1).padStart(3, "0")}`, segment: "B", sent_on: "2026-12-20", replied_on: "2026-12-21", yes_at_price_on: "2026-12-21" }));
  const v = verdict(report(log(100, 9, later), BAR, ["2026-12-07"]));
  assert.equal(v.decision, "continue");
  assert.deepEqual([v.look, v.k, v.n], [100, 9, 130]);
});

test("control: directors and teachers (segment C) and undelivered messages are not in the yes-at-price denominator", () => {
  const c = Array.from({ length: 20 }, (_, i) => row({ contact_id: `C${String(i + 1).padStart(3, "0")}`, segment: "C", replied_on: "2026-12-09" }));
  const bounced = [row({ contact_id: "B900", segment: "B", delivered: "no" })];
  const r = report(log(100, 10, [...c, ...bounced]), BAR, ["2026-12-07"]);
  const yes = r.metrics.find((m) => m.id === "yes_at_price");
  assert.deepEqual([yes.k, yes.n], [10, 100]);
  const replied = r.metrics.find((m) => m.id === "replied");
  assert.deepEqual([replied.k, replied.n], [30, 120], "replies count every segment that was delivered");
});

test("control: names, phone numbers and emails in the log are refused, because the repository is public", () => {
  const rows = [
    row({ contact_id: "Maria" }),
    row({ contact_id: "A002", songs: "llamar al +51 987 654 321" }),
    row({ contact_id: "A003", songs: "maria@example.com" })
  ];
  const errors = report([HEADER, ...rows].join("\n"), BAR, ["2026-12-07"]).errors;
  assert.deepEqual(errors, [
    'line 2: contact_id "Maria" is not a pseudonymous id like A001',
    "line 3: songs looks like a phone number or an email: the log is pseudonymous",
    "line 4: songs looks like a phone number or an email: the log is pseudonymous"
  ]);
});

test("control: an impossible funnel is refused (a yes before a reply, a payment without a yes, a yes and a no)", () => {
  const rows = [
    row({ contact_id: "A001", replied_on: "2026-12-10", yes_at_price_on: "2026-12-09" }),
    row({ contact_id: "A002", paid_on: "2026-12-20" }),
    row({ contact_id: "A003", replied_on: "2026-12-09", yes_at_price_on: "2026-12-09", declined_on: "2026-12-10" }),
    row({ contact_id: "A003", sent_on: "8/12/2026" }),
    row({ contact_id: "A004", sent_on: "2026-02-30" })
  ];
  assert.deepEqual(report([HEADER, ...rows].join("\n"), BAR, ["2026-12-07"]).errors, [
    "line 2: yes_at_price_on (2026-12-09) is before replied_on (2026-12-10)",
    "line 3: paid_on is set but yes_at_price_on is not",
    "line 4: a contact cannot both say yes and decline: keep the later answer",
    'line 5: sent_on "8/12/2026" is not a YYYY-MM-DD date',
    "line 5: contact_id A003 appears twice: one row per person",
    'line 6: sent_on "2026-02-30" is not a YYYY-MM-DD date'
  ]);
});

test("the price check's bar is the money model's step-down share, recomputed from the config's prices", () => {
  assert.deepEqual(priceBarProblems(BAR), []);
  const share = runModel().stepDownShare;
  assert.ok(Math.abs(share - (1 - 11.1071 / 15.1699)) < 1e-4, `hand check from the workbook's kept-per-charge cells: ${share}`);
  // Control: a planted Peru monthly price of S/ 24.90 moves the share the cut must beat, and the shipped bar no longer matches.
  const planted = read("js/billing-config.js").replace("pricePen: 19.9,", "pricePen: 24.9,");
  assert.notEqual(planted, read("js/billing-config.js"), "the planted price must land");
  assert.match(priceBarProblems(BAR, planted).join("\n"), /not the money model's step-down share 0\.4225/);
});

test("price check, look 10: 6 yes only at the lower price is go, 5 is continue, 0 is continue", () => {
  const go = verdict(report(answers(4, 6), BAR, ["2026-12-07"]), "lower_price_share");
  assert.equal(go.decision, "go");
  assert.ok(Math.abs(go.interval.lo - 0.2813) < 1e-4 && Math.abs(go.interval.hi - 0.8518) < 1e-4, JSON.stringify(go.interval));
  assert.equal(verdict(report(answers(5, 5), BAR, ["2026-12-07"]), "lower_price_share").decision, "continue");
  assert.equal(verdict(report(answers(10, 0), BAR, ["2026-12-07"]), "lower_price_share").decision, "continue");
  assert.match(verdict(report(answers(3, 6, 40), BAR, ["2026-12-07"]), "lower_price_share").decision, /too early: 9 of the first look's 10/, "people who said no to both prices are not in the share");
});

test("price check, look 20: 10 is go, 9 and 1 keep S/ 19.90 as not distinguishable, 0 keeps it outright", () => {
  for (const [lower, want] of [[10, "go"], [9, "rework"], [1, "rework"], [0, "stop"]]) {
    assert.equal(verdict(report(answers(20 - lower, lower), BAR, ["2026-12-07"]), "lower_price_share").decision, want, `${lower} of 20`);
  }
  const text = renderReport(report(answers(11, 9), BAR, ["2026-12-07"]));
  assert.match(text, /decision: \*\*rework\*\* at the look of 20 \(9 of 20, 23\.7% to 68\.3%\): not distinguishable at the last look: keep S\/ 19\.90/, "the report says what the decision means, in the bar's words");
});

test("control: a yes at the lower price from someone who said yes at the founding price, or who declined, or before a reply, is refused", () => {
  const rows = [
    row({ contact_id: "A001", replied_on: "2026-12-09", yes_at_price_on: "2026-12-09", yes_at_lower_on: "2026-12-10" }),
    row({ contact_id: "A002", replied_on: "2026-12-09", yes_at_lower_on: "2026-12-10", declined_on: "2026-12-11" }),
    row({ contact_id: "A003", yes_at_lower_on: "2026-12-10" })
  ];
  assert.deepEqual(report([HEADER, ...rows].join("\n"), BAR, ["2026-12-07"]).errors, [
    "line 2: yes_at_lower_on is for people who did not say yes at the founding price: a yes at the founding price is never asked the lower one",
    "line 3: a contact cannot both say yes and decline: keep the later answer",
    "line 4: yes_at_lower_on is set but replied_on is not"
  ]);
});

test("songs are counted once whatever the accents and case, and a quoted cell keeps its comma", () => {
  const rows = [row({ contact_id: "A001", songs: "Bésame mucho; Yesterday" }), row({ contact_id: "A002", songs: "besame  MUCHO" }), row({ contact_id: "A003", songs: "Ojalá, de Silvio" })];
  const { rows: parsed } = parseLog([HEADER, ...rows].join("\n"));
  assert.deepEqual(songTally(parsed), [["besame mucho", 2], ["ojala, de silvio", 1], ["yesterday", 1]]);
});
