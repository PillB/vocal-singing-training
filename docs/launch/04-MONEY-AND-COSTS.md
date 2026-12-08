# Money model and cost sheet

**Written 7 December 2026.** The numbers below are computed by
`qa/launch/money-model.mjs` from three files and nothing else:

- **Option A's prices** from `js/billing-config.js`, run the way the page runs
  it. Change a price there and every row below moves. Since Pablo's decision
  of 7 December 2026 these are also the founding price.
- **Option B (the step-down price the outreach asks about), the founding
  offer, the cohort and the choir licence** from `data/launch/offer.v1.json`.
- **Everything else** (exchange rate, fees, IGV, mix, churn, fixed costs, the
  cost sheet) from `data/launch/money-model.v1.json`, each with its source.
  "Assumption" in a source means nobody has checked it; replace it with the
  first real invoice.

The tables between the markers are generated: run
`node qa/launch/money-model.mjs --write` after changing an input, and
`tests/node/money-model.test.mjs` fails until you do.

## Does it reproduce the September model?

Yes, to the cent, which is the test's outside oracle. The 22 Sep 2026 report
(`VOCAL-STUDIO-SETUP-AND-MONEY.md` in the project files) kept S/ 15.17,
96.43, 23.85 and 152.98 per charge, S/ 16.03 per subscriber a month at the
60/30 mix, and needed **22** paying subscribers. This script gets the same from
today's config, gets **17** once invoicing is free (the gap register's
correction), and moves break-even exactly where the report's price table says
it goes when a price is planted (S/ 14.90 needs 31, S/ 12.90 needs 36,
S/ 22.90 needs 20, everyone Peruvian and monthly).

## The tables

<!-- money-model:start (node qa/launch/money-model.mjs --write) -->
Exchange rate S/ 3.378 per US$. Fixed cost once registered: S/ 339.83 a month.

| Option | Monthly | Yearly | Kept, Peru monthly | Kept, blended | Break-even | …with free invoicing | …all Peru monthly |
|---|---|---|---|---|---|---|---|
| A | S/ 19.90 · US$ 7.99 | S/ 119.90 · US$ 49 | S/ 15.17 | S/ 16.03 | **22** | 17 | 23 |
| B | S/ 14.90 · US$ 4.99 | S/ 89.90 · US$ 29.99 | S/ 11.11 | S/ 10.71 | **32** | 26 | 31 |

Option B keeps 33% less per subscriber, so it needs 50% more paying subscribers to earn what Option A earns.

Total kept a month at each Peru monthly price, with 100 buyers at S/ 19.90 and demand a straight line: a 1% rise in price loses beta% of the buyers. Fixed costs do not move with price, so the bold entry in each column is the most profitable price:

| Peru monthly price | Kept | beta 0.8 | beta 1.2 | beta 1.6 | beta 2 |
|---|---|---|---|---|---|
| S/ 9.90 | S/ 7.04 | 988 | 1,129 | 1,271 | 1,412 |
| S/ 12.90 | S/ 9.48 | 1,215 | 1,348 | 1,482 | 1,615 |
| S/ 14.90 | S/ 11.11 | 1,334 | 1,446 | 1,557 | **1,669** |
| S/ 16.90 | S/ 12.73 | 1,427 | 1,504 | **1,580** | 1,657 |
| S/ 19.90 | S/ 15.17 | 1,517 | **1,517** | 1,517 | 1,517 |
| S/ 22.90 | S/ 17.61 | **1,548** | 1,442 | 1,336 | 1,230 |
| S/ 24.90 | S/ 19.23 | 1,537 | 1,343 | 1,150 | 957 |
| S/ 27.90 | S/ 21.67 | 1,470 | 1,122 | 773 | 425 |
| S/ 30.90 | S/ 24.11 | 1,345 | 812 | 279 | 0 |
| S/ 34.90 | S/ 27.36 | 1,086 | 261 | 0 | 0 |

S/ 14.90 earns more than S/ 19.90 only when beta is above 1.46 on the line, or above 1.08 if demand is a constant-elasticity curve instead. Without any curve: S/ 14.90 earns more only if over 27% of its buyers would not have paid S/ 19.90.

| What one customer may cost to win | 30 days, pays for 2 | 30 days, pays for 1 | Lifetime ÷ 3 |
|---|---|---|---|
| Option A, Peru monthly (founding) | S/ 7.58 | S/ 15.17 | S/ 63.21 |
| Option A, Peru yearly (founding) | S/ 48.21 | S/ 96.43 | S/ 44.64 |
| Option B, Peru monthly | S/ 5.55 | S/ 11.11 | S/ 46.28 |
| 4-week cohort, per learner | S/ 50.00 | S/ 99.99 | S/ 33.33 |
| Choir licence, per choir | S/ 239.20 | S/ 478.41 | S/ 159.47 |

Cohort: 12.7 teacher hours per cohort, S/ 101.33 of teacher per learner, S/ 99.99 kept per learner. Choir licence: S/ 1.64 per member a month, S/ 478.41 kept a year.

| Cost line | Kind | Lean | Base | Full |
|---|---|---|---|---|
| Cloudflare Workers Paid | monthly | S/ 0.00 | S/ 16.89 | S/ 16.89 |
| Domain | monthly | S/ 0.00 | S/ 2.94 | S/ 2.94 |
| Contador, once registered | monthly | S/ 0.00 | S/ 250.00 | S/ 250.00 |
| Electronic invoicing | monthly | S/ 0.00 | S/ 0.00 | S/ 70.00 |
| Test phone, Android entry (Galaxy A06) | oneOff | S/ 0.00 | S/ 339.00 | S/ 339.00 |
| Test phone, iPhone 11 refurbished | oneOff | S/ 0.00 | S/ 969.00 | S/ 1109.00 |
| Voice teachers' curriculum review (2 teachers x 4 h) | oneOff | S/ 0.00 | S/ 520.00 | S/ 520.00 |
| Fonoaudiologo review of pain and strain rules (4 h) | oneOff | S/ 0.00 | S/ 0.00 | S/ 480.00 |
| Usability wave 0 participants (5) | oneOff | S/ 0.00 | S/ 250.00 | S/ 250.00 |
| Pilot participants (4 weeks) | oneOff | S/ 0.00 | S/ 1500.00 | S/ 3000.00 |
| Outside review of payment and licence code | oneOff | S/ 0.00 | S/ 2432.16 | S/ 8107.20 |
| Penetration test | oneOff | S/ 0.00 | S/ 5067.00 | S/ 16890.00 |
| Counsel (the brief in docs/launch/05) | oneOff | S/ 0.00 | S/ 1500.00 | S/ 3000.00 |
| **One-off total** | | **S/ 0.00** | **S/ 12577.16** | **S/ 33695.20** |
| **Monthly total** | | **S/ 0.00** | **S/ 269.83** | **S/ 339.83** |
| Paid back at 50 founding subscribers | | nothing to repay | 24 months | 74 months |
| Paid back at 100 founding subscribers | | nothing to repay | 10 months | 27 months |
| …or by full cohorts of the 4-week offer | | 0 | 13 | 34 |
<!-- money-model:end -->

## How to read them

**Which price earns most.** The scan is the September workbook's own
"Price equilibrium" sheet, recomputed: the same ten prices, the same four
betas, the same straight-line demand indexed to 100 buyers at today's price,
and the test checks eight of its cells. Nobody knows beta for this product, so
the answer is a band, as the workbook said in September: the best price walks
from S/ 22.90 at beta 0.8 down to S/ 14.90 at beta 2.0, and S/ 19.90 is best at
1.2. What moves the decision is the threshold: **S/ 14.90 earns more only if a
1% price rise loses more than 1.46% of buyers** (1.08 if demand is a curve
instead of a line). Adapty's 2026 report finds Education has the flattest price
curve of any app category, which puts this product below the threshold, not
above it. The last line needs no demand curve at all, and it is what the
outreach measures: S/ 14.90 earns more only if more than 27% of the people who
would buy at S/ 14.90 would not buy at S/ 19.90 (`lower_price_share` in
`data/launch/outreach-bar.v1.json`).

**Break-even.** Fixed cost once registered (contador S/ 250, invoicing
S/ 70, Cloudflare US$ 5, domain) over what one subscriber leaves a month. The
"free invoicing" column drops the S/ 70, which the operator runbook found free
at the start (SEE-SOL / APP Emprender). The "all Peru monthly" column is the
worst case the September report tabled.

**The two acquisition ceilings** are what one new customer may cost to win
(ads, a referral fee, a free month) before the business loses money on them.

- *30 days, pays for 2* is Hormozi's client-financed acquisition: the gross
  profit a customer leaves in their first 30 days pays to acquire and serve
  two more. *Pays for 1* is the lenient reading most summaries give. This
  definition is recalled from *$100M Leads* and was not re-read here, so the
  model prints both.
- *Lifetime ÷ 3* is lifetime gross profit over the common LTV:CAC ≥ 3
  benchmark. Monthly lifetime uses the September model's assumed 8% monthly
  churn; yearly uses the industry's 72% first-year cancellation that
  docs/35-PRICING.md cites. Neither is measured: no subscriber exists.

What the ceilings say, plainly: **a founding monthly subscriber can pay for
about S/ 7.58 of acquisition in its first month** (S/ 5.55 at S/ 14.90). No
paid channel buys a paying customer for that. Paid acquisition only becomes possible through the
yearly plan (paid up front) or the cohort (S/ 50 to S/ 100 per learner).
That is the case for a higher-priced offer: not that it earns more, but that
it can pay for the next customer.

**The cost sheet** has three scenarios.

- *Lean*: prove demand with no registration. S/ 0 up front and S/ 0 a month,
  and checkout stays closed, because the outside review and the penetration
  test are release gates for AI-written payment code (pending-fixes report,
  gaps 16 and 17). This is the scenario the outreach runs in.
- *Base*: open one payment rail responsibly: the RUC and a contador, a scoped
  outside review, a scoped manual penetration test, two test phones, wave-0
  usability and the 4-week pilot.
- *Full*: base plus a security firm's test, a fonoaudiólogo's review of the
  pain and strain rules, a larger pilot and paid invoicing.

**The payback rows are the uncomfortable finding.** At the founding price the
base scenario's one-off costs (S/ 12,577, three fifths of it the review and the
penetration test) take about two years to repay at 50 subscribers and 10
months at 100 (four years and 16 months at S/ 14.90). Thirteen full cohorts
would pay for them instead. So the order
that does not lose money is: outreach in the lean scenario, then the cohort
(which needs a teacher, not a payment rail on the app's own code), then the
review and the test, then the rail.

## What the model leaves out

- **Income tax.** 10% under the RMT up to 15 UIT; the September report covers
  it.
- **Refunds and chargebacks.** Creem keeps its fee on a refund and charges
  US$ 25 for a chargeback. The 14-day guarantee will cost something; nobody
  can say how much until people pay.
- **Pablo's time.** The largest real cost, and not a cash line.
- **Advertising actuals.** The ceilings say what a customer may cost, not what
  one does cost; that needs a channel test.
- **The exchange rate moving.** The model ships at the September rate
  (S/ 3.378) so it reproduces that report; docs/35 cites S/ 3.446 for
  26 Oct 2026. `node qa/launch/money-model.mjs --fx 3.446` shows the
  difference (the dollar rows gain about 2%).

## Sources read for this sheet (December 2026)

| Line | Source |
|---|---|
| Cloudflare Workers Paid, US$ 5 a month minimum | [developers.cloudflare.com/workers/platform/pricing](https://developers.cloudflare.com/workers/platform/pricing/) |
| Creem 3.9% + US$ 0.40, no monthly or setup fee | [creem.io/pricing](https://creem.io/pricing) |
| Lima singing lessons, S/ 65 an hour on average, 102 teachers | [superprof.pe](https://www.superprof.pe/clases/canto/lima/) |
| Galaxy A06 from S/ 339 in Peru | [libero.pe](https://libero.pe/tecnologia/2025/04/11/samsung-a06-tumba-xiaomi-motorola-android-barato-2025-memoria-1tb-pantalla-hd-precio-caracteristicas-review-284251) |
| Refurbished iPhone 11, S/ 969 lowest, S/ 1,109 to 1,227 typical | [falabella.com.pe](https://www.falabella.com.pe/falabella-pe/shop/iphone-11-reacondicionado) |
| "A pentest for a simple web app on a single server costs around $5,000" (updated 12 Nov 2026) | [getastra.com](https://www.getastra.com/blog/penetration-testing/cost/) |
| Mercado Pago, the contador, invoicing, the domain, the 60/30 mix, 8% churn | `VOCAL-STUDIO-SETUP-AND-MONEY.md` (project files), 22 Sep 2026, re-read 3 Nov 2026 |
| The price scan's prices, betas and straight-line demand | The September money workbook (project files, private), sheet "Price equilibrium" |
| "Education has the flattest pricing curve of any category" | [Adapty, State of in-app subscriptions 2026](https://adapty.io/state-of-in-app-subscriptions/) (12 Mar 2026) |
