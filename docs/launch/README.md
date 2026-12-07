# Offer and launch pack

**Started 7 December 2026.** What it takes to put one offer in front of real
buyers, and to know whether it sold, before more is built. It answers the
offer half of the pending-fixes report's gap 2 (nothing can be sold, the price
is undecided), the agent half of gap 10 (privacy and legal), the offer test of
gap 18, and the completeness critic's missing build budget and price ladder.

| File | What it is | Who acts on it |
|---|---|---|
| [01-PRICE-DECISION-MEMO.md](01-PRICE-DECISION-MEMO.md) | docs/41's Option A against B, the recommendation (B, sold as a founding price), and the higher-priced offer (a 4-week cohort with a Lima teacher; a choir licence as the alternative) | Pablo: one dated row in docs/41 |
| [02-OUTREACH-ES.md](02-OUTREACH-ES.md) | Spanish warm-outreach messages with the founding offer and the 14-day guarantee, asking which songs people want to sing | Pablo sends them |
| [03-TRACKING-SHEET.md](03-TRACKING-SHEET.md) | The log, the bar committed before the first message, and how to read it with Wilson intervals | Pablo logs; the script reads |
| [04-MONEY-AND-COSTS.md](04-MONEY-AND-COSTS.md) | Break-even recomputed from the price file, both acquisition ceilings, and a three-scenario cost sheet | Read before spending |
| [05-COUNSEL-BRIEF.md](05-COUNSEL-BRIEF.md) | Twelve questions for a Peruvian lawyer, in Spanish, ordered by when the answer is needed | Counsel answers |

The machine-readable parts:

- `data/launch/offer.v1.json`: the founding offer, Option B's prices, the
  cohort and the choir licence.
- `data/launch/money-model.v1.json`: every input to the money model, with its
  source.
- `data/launch/outreach-bar.v1.json`: the bar, committed before the first
  message.
- `data/launch/outreach-log.template.csv`: the log's columns.
- `qa/launch/money-model.mjs` and `qa/launch/outreach-report.mjs`: the two
  scripts.

## What the tests hold

| Test | What turns it red | Mutants |
|---|---|---|
| `tests/node/offer-consistency.test.mjs` | A trial length that differs between the terms (es, en, description), the privacy page (es, en), `freeTrialDays`, `DEFAULT_TRIAL_DAYS` and `wrangler.toml`; the trial-length experiment switched on while the terms name one length; a refund window that differs between the two languages or from the offer's guarantee; an outreach message that names another guarantee, trial or price, promises a price for life, a discount from a price never charged, an AI coach or a result, or drops the songs question; the founding offer marked on sale before the terms have a founding-price clause | OF1 to OF6 |
| `tests/node/money-model.test.mjs` | The model no longer reproducing the September report (15.17, 96.43, 23.85, 152.98, 16.03, 22), a planted price not moving break-even to the report's own figure, a cost line with no source, a price copied into the inputs, or the doc's tables going stale | OF7 to OF10 |
| `tests/node/outreach-tracker.test.mjs` | A log read with no bar, against a bar dated or changed after the first message, decided between looks or with the wrong interval, or holding a name, phone number or email | OF11 to OF17 |

On 7 December 2026, `freeTrialDays: 14` passed every other Node test; only
the asset-stamp check noticed the file had changed, and `npm run assets:bump`
silences it. `DEFAULT_TRIAL_DAYS = 14` was caught, but only by literal 7s in
the worker's own unit tests, which a deliberate change edits with it. The
mutants live in the claims set of `qa/mutate.mjs` until that file is split per
set.

## Phase 2, after the payment queue lands

Waits for PRs #72 to #75 and the deploy thread, because they add tables:

1. `DELETE /v1/me` over every table in `schema.js`, with a scan that finds 0
   rows for the account afterwards, except tables the records of processing
   keep by law.
2. A record of processing activities checked against `schema.js`: a table
   missing from it turns a test red.
3. A server-side allowlist of event properties.
4. The minimum age of 14 in both languages (counsel's question 8), with a
   test that fails on "13 años".
5. An incident runbook with the 48-hour clocks (DS 016-2024-JUS art. 34;
   counsel's question 11).
