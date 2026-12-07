# Tracking the outreach against a bar set before it starts

**Written 7 December 2026.** How to log the warm outreach of
[02-OUTREACH-ES.md](02-OUTREACH-ES.md) and read it without fooling yourself.

## The bar, committed before the first message

`data/launch/outreach-bar.v1.json` fixes, before anyone has replied:

| | |
|---|---|
| What decides | **Yes at the price**: contacts in segments A and B who said "yes, keep me a founding place at S/ 19.90", out of the messages delivered to A and B |
| The bar | **5%** |
| When it is read | Only at **100** and **200** delivered messages, in the order they were sent |
| The interval | Wilson, two-sided 97.5% at each look (Bonferroni over the two looks) |
| Go | The interval's lower bound is at least 5%: open one payment rail and start the RUC steps |
| Stop | The upper bound is below 5%: the offer does not sell even to people who know you; rework it before building more |
| Otherwise | Continue to 200; anything not "go" at 200 is **rework** |

In practice: **10 yes out of the first 100 is go; none is stop.** At 200,
17 is go and 3 or fewer is stop.

Why 5%: a "yes" with no money is cheap, so the bar is low and the real test
comes when a rail opens (paid of yes, proposed at a 30% lower bound, to be
committed before the payment links go out). But 5% is more than twice the
2.1% freemium conversion the September model assumes for strangers, so a warm
list that cannot clear it falsifies that model too.

Why two fixed looks: deciding whenever the numbers look good finds a "go" by
chance far more often than 5% of the time. The report counts only the first
100 or 200 messages, so a few more messages sent afterwards cannot move a
decision between looks.

## The price check, committed with it

Pablo chose S/ 19.90 as the founding price because it is the profitable one
([01](01-PRICE-DECISION-MEMO.md)). The outreach checks that choice with a
second bar in the same file, `lower_price_share`:

| | |
|---|---|
| Who is asked | Anyone in A or B who answered no or maybe to message 2, once, with message 2b: "si Pro costara S/ 14.90 al mes, ¿cambiaría tu respuesta?" |
| What is counted | Of everyone who said yes at either price, the share who said yes only at S/ 14.90 (`yes_at_lower_on`) |
| The bar | **26.78%**. At S/ 14.90 every S/ 19.90 yes still buys, plus the new ones, each keeping S/ 11.11 instead of S/ 15.17, so S/ 14.90 earns more only above 1 − 11.11 / 15.17. `tests/node/outreach-tracker.test.mjs` recomputes it from `js/billing-config.js` |
| When it is read | At **10** and **20** yeses, same 97.5% Wilson interval |
| Lower the price | The lower bound is at least 26.78%: move the founding price to S/ 14.90 for everyone before a rail opens, and commit a new bar |
| Keep S/ 19.90 | The upper bound is below 26.78%, or, at 20 yeses, the two cannot be told apart |

In practice: at 10 yeses, 6 that came only at S/ 14.90 lowers the price; at
20, it takes 10, and 0 keeps S/ 19.90 outright. The burden of proof is on
lowering on purpose: S/ 19.90 needs 22 subscribers to break even against 32,
and a price can be lowered any day but not raised without breaking the
founding promise. The bar uses the monthly plan; with 30% choosing
yearly it would be 26.5%, so the difference does not matter. If bar 1 ends in rework with few yeses, this check will be
"too early", and the yeses it did collect still say whether the rework should
try S/ 14.90.

## The other counts

The replies count is reported too, with its interval, to judge the message
rather than the offer. Directors and teachers (segment C) are not in the
yes-at-price count: they are asked for an opinion, not to buy.

## The sheet

Make a private sheet (Google Sheets is fine) with the columns of
`data/launch/outreach-log.template.csv`, one row per person:

| Column | What goes in it |
|---|---|
| `contact_id` | A001, B001, C001: a code, never a name. The list of who is who stays with you |
| `segment` | A, B or C ([02](02-OUTREACH-ES.md#a-quién-y-cuántos)) |
| `channel` | whatsapp, instagram, email, in_person or other |
| `sent_on` | The day the first message went out, as 2026-12-08 |
| `delivered` | yes, or no if it bounced |
| `replied_on`, `yes_at_price_on`, `yes_at_lower_on`, `paid_on`, `declined_on` | The day each happened, or empty. `yes_at_lower_on` only for someone who did not say yes at S/ 19.90 |
| `cohort_interest` | yes, no or maybe, after message 5 |
| `objection` | price, time, doubt_works, shy, no_need, privacy or other |
| `songs` | The songs named, separated by `;` |

**No names, phone numbers or emails anywhere in it.** The repository is
public. The report refuses a cell that looks like a phone number or an email,
and an id that is not a code. Keep the exported file as
`data/launch/<anything>.private.csv` (git ignores it) or outside the
repository.

## Reading it

Export the sheet as CSV and run:

```sh
node qa/launch/outreach-report.mjs data/launch/outreach.private.csv
```

It prints each metric with its interval, the decision at the last look
reached ("too early" before 100), the songs named most often, the objections
and the cohort interest. It prints nothing but the problems when:

- the bar file is missing, has no threshold, looks or date;
- the first message was sent before the bar's date;
- git shows the bar file changing after the first message, or never committed;
- a row's dates are out of order (a yes before a reply, a payment with no yes)
  or a person appears twice;
- one person has two answers that cannot go together (a yes at S/ 19.90 and
  at S/ 14.90, or a yes and a decline).

So **merge the pack's PR before the first message**: a bar that reaches main
after replies exist looks, to git, like a bar moved after the fact.

## What this cannot tell you

- Whether strangers will pay. Warm contacts like you; that is why the bar is
  only the first gate.
- Which message works best. With a hundred people there is no power to
  compare wordings; send the same messages to everyone.
- Whether the app teaches anyone to sing. That is the pilot's question (study
  kit, docs/68 once it lands).
