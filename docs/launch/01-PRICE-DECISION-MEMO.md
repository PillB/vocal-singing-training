# Price decision memo: the founding price, and an offer that pays for acquisition

**For Pablo, 7 December 2026.** Decision recorded the same day: a dated row in
[docs/41](../41-PRO-VS-FREE.md#decision-record).

## The decision

Pablo, in the project thread: "use a price that is profitable", then
"research and validate". Recorded: **Option A's prices are the founding
price.** S/ 19.90 or US$ 7.99 a month, S/ 119.90 or US$ 49 a year (the prices in
`js/billing-config.js`), fixed for the first 100 members while they stay
subscribed, the terms' 14-day refund, and nothing charged until a payment rail
opens. S/ 14.90 is not offered; the outreach asks about it as a question, to
validate the choice.

This sets aside [docs/41](../41-PRO-VS-FREE.md)'s default rule (B "is worth
taking if Option A is not going to be built within a month"; it is 34 days
later and no take history exists). Its critique still stands, and it is the
first trade-off below.

## Why S/ 19.90 is the profitable price

From `qa/launch/money-model.mjs` ([04-MONEY-AND-COSTS.md](04-MONEY-AND-COSTS.md)),
which reproduces the September workbook's break-even of 22 and its
price-equilibrium sheet cell for cell:

| | Option A, recorded | Option B |
|---|---|---|
| Monthly / yearly | S/ 19.90 · US$ 7.99 / S/ 119.90 · US$ 49 | S/ 14.90 · US$ 4.99 / S/ 89.90 · US$ 29.99 |
| Kept per subscriber a month (60% Peru, 30% yearly) | S/ 16.03 | S/ 10.71 |
| Paying subscribers to break even once registered | **22** | **32** |
| What a monthly subscriber can pay to win the next one in 30 days | S/ 7.58 | S/ 5.55 |

1. **Per subscriber, A keeps half again as much.** The fixed sol Mercado Pago
   takes and the IGV are a larger share of a cheaper charge.
2. **A cut pays only if demand is very sensitive.** S/ 14.90 earns more than
   S/ 19.90 only if a 1% price rise loses more than 1.46% of buyers (the
   workbook's straight-line demand), or 1.08% if demand is a curve. Adapty's
   2026 report finds Education has "the flattest pricing curve of any
   category: charging more doesn't move LTV meaningfully", which is a
   sensitivity near 1: under the line's threshold, and just under the
   curve's. RevenueCat's 2026 report shows no sign that price kills
   conversion: high-priced apps convert 2.8% of downloads to paid by day 35,
   mid-priced 2.0%, low-priced 1.4%. That compares different apps, so it is
   not a measure of this product's sensitivity.
3. **The market already pays it.** Re-checked for this memo: ELSA Speak, the
   closest analogue, charges S/ 19.90 in Peru (docs/35 found Vocal Image and a
   Spanish oratory coach there too). Spotify Premium Individual is S/ 20.90.
   S/ 19.90 is 1.6% of the S/ 1,230 minimum wage. A year of Pro costs less than
   two private lessons in Lima (S/ 65 each). RevenueCat's Education medians
   are US$ 9.99 a month and US$ 44.99 a year, so US$ 7.99 and US$ 49 sit at the
   category's level.
4. **It is the September decision, unchanged.** docs/35's "Why S/ 19.90 and
   not S/ 14.90" and the workbook (which keeps S/ 14.90 only as "the price we
   rejected") reached it with older data; nothing found in December
   contradicts it.
5. **The customer research says how to charge, not how much.** In the
   November study (docs/48), 116 of 354 negative Spanish app reviews were
   about paying to practise and 66 about charges, cancelling or refunds. So
   the offer leads with nothing charged today, the 14-day refund and
   cancelling any time, and practice stays free without limit. Its synthetic
   panel rated paying higher at half price (S/ 9.90), so price matters, but
   that reading failed its own reliability checks and cannot size the effect.
6. **Lowering is easy, raising is not.** If the price ever falls, founding
   members pay the lower one automatically (`data/launch/offer.v1.json`). A
   rise would break the founding promise.

## How it is validated, before any money changes hands

All three bars are committed in `data/launch/outreach-bar.v1.json` before the
first message, and `qa/launch/outreach-report.mjs` refuses to report against
a bar that moved after it ([03-TRACKING-SHEET.md](03-TRACKING-SHEET.md)).

1. **Does S/ 19.90 sell to people who know you?** Go if at least 5% of
   delivered messages in segments A and B say "keep me a founding place",
   judged by the Wilson interval at 100 and 200 messages.
2. **Would S/ 14.90 earn more?** Anyone who says no or maybe is asked once,
   as a question: "¿y si fuera S/ 14.90 al mes?". At S/ 14.90 everyone who said
   yes at S/ 19.90 still buys, plus the new yeses, each keeping S/ 11.11
   instead of S/ 15.17. So S/ 14.90 wins only if over **26.78%** of all the
   yeses came only at S/ 14.90; a test recomputes that number from the
   config. The price moves only if the interval's lower bound clears it
   (judged at 10 and 20 yeses); anything less keeps S/ 19.90. This step needs
   no guess about the shape of demand.
3. **Do the yeses pay?** When a rail opens, a new bar is committed first:
   proposed, 30% of the yeses pay within 14 days. The workbook's advice
   stands: do not register the RUC until about 25 people have shown with
   money that they would pay.

## The trade-offs, all of them

- **docs/41's critique is unanswered.** Until a take history ships, Pro is a
  bundle of conveniences, and the closest apps sell such bundles for US$ 3.99
  to 5. If bar 1 fails, the cause may be the bundle rather than the price;
  the log's objection column (price, time, doubt it works…) tells them apart.
- **Fewer buyers at first.** A higher price means fewer testimonials and
  slower learning, even when it earns more.
- **Adapty warns of overcharging in Latin America**, where purchasing power is
  lower. The soles price is already localised (about 60% of the dollar price
  at the exchange rate, docs/35), and bar 2 is there to catch it.
- **The step-down question tells some people a lower price is possible.**
  They may wait for it. It is asked only after a no or a maybe, framed as
  help deciding the price, never as an offer; anyone who is later charged
  less is a founding member who gets the lower price anyway.
- **Hearing S/ 19.90 first makes S/ 14.90 look cheaper** than it would on its
  own, which inflates the yeses at S/ 14.90. That bias favours the cut, so the
  burden of proof stays on lowering.
- **Founding members keep S/ 19.90 while they stay** even if a take history
  later justifies more. The terms renew "al precio vigente"; a price that
  does not rise needs a clause in both languages before the first founding
  charge (counsel's question 3), and the test refuses to mark the offer on
  sale without it. The 100 places are in the offer file and must be honoured:
  false scarcity would be a deceptive practice.
- **Every yes is stated intent.** Bars 1 and 2 are cheap talk; bar 3 is the
  test that counts.

## The higher-priced offer: «Reto 4 semanas: tu canción»

The pending-fixes report's sharpest Hormozi point is that the dream outcome
for most beginners is singing one song, and the app has no song-level scoring.
A teacher can give that today.

- **What:** a group of up to 10, one 1-hour video class a week for 4 weeks
  with a Lima voice teacher, two short recordings of your song reviewed each
  week, and 3 months of Pro. **S/ 249.**
- **Why it pays for acquisition:** S/ 99.99 kept per learner after IGV, the
  fee and the teacher, against S/ 15.17 for a founding month. Its 30-day
  ceiling is S/ 50 per customer against S/ 7.58. One full cohort keeps about
  S/ 1,000, and 13 would pay for the base launch costs (review, penetration
  test, phones, pilot).
- **The anchor:** a private singing lesson in Lima averages S/ 65 an hour
  (Superprof, 102 teachers), so four private lessons cost about S/ 260. The
  cohort gives less one-to-one time and more feedback on the song itself.
- **Costs and risks:** 12.7 teacher hours per cohort at S/ 80 an hour (above
  the S/ 65 average, to attract a good teacher). Recordings leave the phone:
  that does not break the app's promise, which is about the app, but it needs
  consent, a retention period and a channel decision before any recording is
  collected (counsel's question 6, and the study kit's consent form). One
  teacher serves 10 people. A cohort needs its own refund rule; proposal: a
  full refund until the second class.

**The alternative: a choir licence.** Pro for up to 30 members for a year,
S/ 590, delivered as gift codes the worker already issues. S/ 478 kept, no
teacher, no recordings. Against it: an institution needs a factura (so a
RUC), many choirs have no budget, members under 14 need parental consent
(question 7), and S/ 1.64 per member a month could replace individual
subscriptions. Ask directors (message 6); build nothing.

**Recommendation:** ask about the cohort in the outreach (message 5) and
recruit one teacher (message 7). Run the first cohort only after counsel
answers question 6 and the consent form exists.

## What you do

1. **Nothing to choose.** The decision row is in
   [docs/41](../41-PRO-VS-FREE.md#decision-record).
2. **Merge the pack's PR before the first message**, so the outreach bars are
   in git before any reply exists.
3. **Send the messages** in [02-OUTREACH-ES.md](02-OUTREACH-ES.md) over a
   week (about 3 hours), and log them as in
   [03-TRACKING-SHEET.md](03-TRACKING-SHEET.md).
4. **Send [05-COUNSEL-BRIEF.md](05-COUNSEL-BRIEF.md) to a lawyer**, questions
   1 to 5 first.

## Sources (read December 2026)

| Claim | Source |
|---|---|
| Education's flat pricing curve; overcharging risk in Latin America | [Adapty, State of in-app subscriptions 2026](https://adapty.io/blog/mobile-app-monetization-2026/), 12 Mar 2026 |
| Day-35 download-to-paid by price tier; Education median prices | [RevenueCat, State of Subscription Apps 2026](https://www.revenuecat.com/state-of-subscription-apps-2026/) |
| Spotify Premium Individual S/ 20.90 | [spotify.com/pe/premium](https://www.spotify.com/pe/premium/) |
| ELSA Speak S/ 19.90 in Peru; Vocal Image and an oratory coach at S/ 19.90 | [docs/35](../35-PRICING.md), verified 2026-10-28 |
| Minimum wage S/ 1,230 from 1 Oct 2026 | [El Peruano](https://elperuano.pe/noticia/305879-desde-hoy-rige-la-nueva-rmv-sueldo-minimo-sube-a-s-1230-y-cambia-otros-conceptos-laborales) |
| Lima private singing lesson, S/ 65 an hour | [superprof.pe](https://www.superprof.pe/clases/canto/lima/) |
| The 22-subscriber break-even, the price-equilibrium sheet, "the price we rejected" | The September money workbook and `VOCAL-STUDIO-SETUP-AND-MONEY.md` (project files, private) |
| Reviews about paying, charges and refunds; the half-price control | [docs/48](../48-CUSTOMER-RESEARCH-AND-MESSAGING.md), 21 Nov 2026 |
