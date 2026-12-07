# Price decision memo: Option A or B, and an offer that pays for acquisition

**For Pablo, 7 December 2026.** One decision is needed: a dated row in
[docs/41](../41-PRO-VS-FREE.md#decision-record). Everything else in this pack
works whichever option you pick.

## The decision

[docs/41](../41-PRO-VS-FREE.md) (3 November) found that Pro is a bundle of
conveniences priced above the convenience band, and gave two ways out: make
Pro worth S/ 19.90 by building a take history (**Option A**), or drop to
S/ 14.90 and US$ 4.99, level with VocalGYM (**Option B**). Its own rule: B "is
worth taking if Option A is not going to be built within a month." It is now 34
days later, and no take history exists on main or in any open PR. **By the
document's own rule the default is B.**

## What each option costs

From `qa/launch/money-model.mjs` ([04-MONEY-AND-COSTS.md](04-MONEY-AND-COSTS.md)),
which reproduces the September model's break-even of 22 from today's config:

| | Option A | Option B |
|---|---|---|
| Monthly / yearly | S/ 19.90 · US$ 7.99 / S/ 119.90 · US$ 49 | S/ 14.90 · US$ 4.99 / S/ 89.90 · US$ 29.99 |
| Kept per subscriber a month (60% Peru, 30% yearly) | S/ 16.03 | S/ 10.71 |
| Paying subscribers to break even once registered | **22** | **32** |
| …with free invoicing | 17 | 26 |
| What a monthly subscriber can pay to win the next one in 30 days | S/ 7.58 | S/ 5.55 |

B keeps a third less per subscriber, so it needs half again as many paying
subscribers to earn what A earns. docs/41 names only B's monthly prices; the
yearly ones above keep today's ratio of about six months and are this memo's
proposal.

## What an expert would reject in each

- **A, by a pricing strategist:** it holds a price that nobody has ever been
  asked to pay, for a bundle docs/41 itself calls conveniences, and it delays
  the first sale until a feature is built that costs storage per user. The
  closest apps sell that kind of bundle at US$ 3.99 to 5.
- **B, by Hormozi:** cutting price is the weakest lever; add value instead.
  And a price cut after launch is hard to undo. At US$ 4.99 Creem's fixed
  US$ 0.40 is 12% of the charge instead of 9%.
- **Both, by any researcher:** the choice is being made with no buyer
  evidence at all, and docs/41 says so. The cheapest evidence is the warm
  outreach ([02-OUTREACH-ES.md](02-OUTREACH-ES.md)), which runs under either
  option.

## Recommendation

**Record B, and sell it as a founding price.** S/ 14.90 a month (US$ 4.99),
S/ 89.90 a year (US$ 29.99), fixed for the first 100 members while they stay
subscribed, with the terms' 14-day refund. Keep A as the plan for the price new
members pay after the founding window, once a take history ships and the
outreach shows people pay.

Why: B is the document's own default; a founding price turns the cut into a
reward for joining early, so A can still come later for new members without
raising anyone's price; and it needs no claim of a discount from a price that
was never charged.

The trade-offs, all of them:

- Founding members keep S/ 14.90 even after A ships: up to 100 × S/ 5.32 =
  S/ 532 a month less than A, if every one of them would have paid A.
- Break-even rises from 22 to 32 subscribers (26 with free invoicing).
- The terms renew "al precio vigente". A price that does not rise needs a
  clause in both languages before the first founding charge; the test refuses
  to mark the offer on sale without it, and the draft is counsel's question 3.
- A founding offer is scarce by design (100 places). Scarcity that is not
  real would be a deceptive practice, so the 100 is in
  `data/launch/offer.v1.json` and must be honoured.

What would change this: a "go" on the outreach bar at S/ 14.90 says the offer
sells to people who know you, not that S/ 19.90 would not. Test A's price on
the second round only with a new bar committed first.

## The higher-priced offer: «Reto 4 semanas: tu canción»

The pending-fixes report's sharpest Hormozi point is that the dream outcome
for most beginners is singing one song, and the app has no song-level scoring.
A teacher can give that today.

- **What:** a group of up to 10, one 1-hour video class a week for 4 weeks
  with a Lima voice teacher, two short recordings of your song reviewed each
  week, and 3 months of Pro. **S/ 249.**
- **Why it pays for acquisition:** S/ 99.99 kept per learner after IGV, the
  fee and the teacher, against S/ 11.11 for a founding month. Its 30-day
  ceiling is S/ 50 per customer against S/ 5.55. One full cohort keeps about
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

1. **Choose A or B.** Add one row to the decision record in
   [docs/41](../41-PRO-VS-FREE.md#decision-record), or answer the card in the
   thread and the row is written for you.
2. **Merge the pack's PR before the first message**, so the outreach bar is
   in git before any reply exists.
3. **Send the messages** in [02-OUTREACH-ES.md](02-OUTREACH-ES.md) over a
   week (about 3 hours), and log them as in
   [03-TRACKING-SHEET.md](03-TRACKING-SHEET.md).
4. **Send [05-COUNSEL-BRIEF.md](05-COUNSEL-BRIEF.md) to a lawyer**, questions
   1 to 5 first.
