/**
 * VG-139, open and pinned here as `todo` with its controls: a proration of
 * the period, processed after a refund or dispute made inside that period,
 * claims the period and gives back the days the reversal cut (round 8's red
 * team, later-payment lens). Pre-existing: `main`, round 7, round 8 and
 * round 9 answer the same, on every store.
 *
 * A mid-cycle upgrade charged at once (a proration naming the rest of the
 * period) is not the payment that bought the period. With month one refunded
 * an hour after it, the provider's order (the proration, then the refund)
 * ends access at the refund: 403. Processed the other way round (Stripe
 * "doesn't guarantee the delivery of events in the order that they're
 * generated", docs.stripe.com/webhooks), the proration's floor lengthens the
 * cut period back to its end and claims it: Pro with a token to month one's
 * end, and on a yearly plan for the 265 days left of the year. The controls:
 * the proration with nothing given back keeps the period.
 *
 * Route to weigh (the red team's): a payment does not take the claim by
 * lengthening a period that a reversal of the period's buyer cut when it
 * names no end beyond what that buyer bought.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ENVS, NOW, DAY, H, PM, PY, created, updated, paid, checkout, refund, dispute, run, orders, short } from "./stripe-history-kit.mjs";

const T0 = NOW - 15 * DAY;
const R = T0 + 30 * DAY;
const PRORATED_AT = T0 + 10 * DAY - H;
const BACK_AT = T0 + 10 * DAY;
const BASE = [
  created("evt_c", T0, PM, T0, R),
  paid("evt_p1", T0, "in_1", "pi_1", T0, R, "subscription_create", PM),
  updated("evt_a1", T0, PM, "active", T0, R),
  checkout(T0 + 1)
];
const PRORATION = paid("evt_pr", PRORATED_AT, "in_pr", "pi_pr", PRORATED_AT, R, "subscription_update", PM, { total: 500 });

for (const [store, makeEnv] of ENVS) {
  for (const [how, back] of [["refunded", refund("evt_b1", BACK_AT, "pi_1", T0)], ["disputed", dispute("evt_b1", BACK_AT, "pi_1")]]) {
    test(`VG-139, Stripe, ${store}: month one ${how} an hour after a proration of month one: no token, in both orders`, { todo: "VG-139: processed after the reversal, the proration claims the period" }, async () => {
      const wrong = [];
      for (const order of orders({ proration: [PRORATION], back: [back] })) {
        const o = await run(makeEnv, [...BASE, ...order.events]);
        if (o.status === 200 || o.token || o.record.periodEnd > BACK_AT) {
          wrong.push(`${order.label}: ${short(o)}`);
        }
      }
      assert.equal(wrong.length, 0, wrong.join("\n"));
    });
  }
  test(`VG-139 control, Stripe, ${store}: the proration with nothing given back keeps month one to R, in either order`, async () => {
    const o = await run(makeEnv, [...BASE, PRORATION]);
    assert.ok(o.status === 200 && o.token && o.record.periodEnd >= R, short(o));
  });
}

// The yearly form: the annual payment pi_y (Y0..YE); 90 days in, an upgrade
// charged at once as a proration naming the rest of the year (P..YE); an hour
// later the annual payment is refunded or disputed. Provider order: 403.
// Processed after the reversal, the proration claims the year: 265 days of Pro.
const Y0 = NOW - 100 * DAY;
const YE = Y0 + 365 * DAY;
const P = Y0 + 90 * DAY;
const YEARLY = [
  created("evt_yc", Y0, PY, Y0, YE),
  paid("evt_py", Y0, "in_y", "pi_y", Y0, YE, "subscription_create", PY),
  updated("evt_ya", Y0, PY, "active", Y0, YE),
  checkout(Y0 + 1)
];
const YEAR_PRORATION = paid("evt_ypr", P, "in_ypr", "pi_ypr", P, YE, "subscription_update", PY, { total: 4000 });
for (const [store, makeEnv] of ENVS) {
  for (const [how, back] of [["refunded", refund("evt_yb", P + H, "pi_y", Y0)], ["disputed", dispute("evt_yb", P + H, "pi_y")]]) {
    test(`VG-139, Stripe, ${store}: the annual payment ${how} an hour after a proration of the year: no token, in both orders`, { todo: "VG-139: processed after the reversal, the proration claims the year" }, async () => {
      const wrong = [];
      for (const order of orders({ proration: [YEAR_PRORATION], back: [back] })) {
        const o = await run(makeEnv, [...YEARLY, ...order.events]);
        if (o.status === 200 || o.token || o.record.periodEnd > P + H) {
          wrong.push(`${order.label}: ${short(o)}`);
        }
      }
      assert.equal(wrong.length, 0, wrong.join("\n"));
    });
  }
  test(`VG-139 control, Stripe, ${store}: the year's proration with nothing given back keeps the year`, async () => {
    const o = await run(makeEnv, [...YEARLY, YEAR_PRORATION]);
    assert.ok(o.status === 200 && o.token && o.record.periodEnd >= YE, short(o));
  });
}
