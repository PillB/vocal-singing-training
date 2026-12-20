/**
 * Entry point for `node --test workers/entitlements/test`.
 *
 * Node 22 treats positional arguments to `--test` as glob patterns, so a bare
 * directory resolves through this folder's package.json `main` instead of being
 * recursively searched. Importing every suite here keeps that command working
 * on Node 22 while `node --test workers/entitlements/test/*.test.mjs` (and the
 * directory recursion Node 20 does) still work unchanged.
 */

import "./config.test.mjs";
import "./d1-fake.test.mjs";
import "./license.test.mjs";
import "./stripe.test.mjs";
import "./mercadopago.test.mjs";
import "./creem.test.mjs";
import "./own-period-end.test.mjs";
import "./plan-and-cancel.test.mjs";
import "./store.test.mjs";
import "./router.test.mjs";
import "./site-client.test.mjs";
import "./accounts.test.mjs";
import "./grants.test.mjs";
import "./trial-arm.test.mjs";
import "./trial-killers.test.mjs";
import "./progress.test.mjs";
import "./progress-race.test.mjs";
import "./cost.test.mjs";
import "./google.test.mjs";
import "./email.test.mjs";
import "./erasure.test.mjs";
import "./api.test.mjs";
import "./stats.test.mjs";
import "./events.test.mjs";
// The two site designs' events and the admin route that reads them (#33). On
// main it ran only under the glob in test:core, so `npm run test:worker` and
// `node --test workers/entitlements/test` skipped it; the guard in
// config.test.mjs (from #26) caught that on the merge.
import "./layouts.test.mjs";
// The voice-type finder's live calibration (src/voice-calibration.js).
import "./voice-calibration.test.mjs";
// The voice-type finder's anonymous counts (src/voice-counts.js).
import "./voice-counts.test.mjs";
import "./reports.test.mjs";
import "./complaints.test.mjs";
import "./scrub-killers.test.mjs";
import "./refunds.test.mjs";
import "./price-table.test.mjs";
// QA round 4's five tests for mutants this suite let survive. Each one was
// checked to fail against the mutant it targets before being adopted.
import "./qa-round4-worker.test.mjs";
import "./qa-round4-defects.test.mjs";
// The claim docs/43 2.1 asks the operator to act on: a webhook resent by hand
// carries a new event id, so the marker cannot dedupe it and the write has to be
// idempotent on its own key. Adding this file without this line is what the
// guard in config.test.mjs caught, which is the whole reason that guard exists.
import "./resend-idempotent.test.mjs";
// Killers for mutants the suites above let live, found while splitting #26's
// worker functions under main's complexity ceiling. Each fails on its mutant
// and passes on the code, pre-split and split alike.
import "./split-store.test.mjs";
import "./split-stripe-mp.test.mjs";
import "./split-creem.test.mjs";
import "./split-routes.test.mjs";
import "./split-reports.test.mjs";
// The payment ledger in D1: one transaction per webhook, every race forced by
// a barrier and checked against the KV store it replaced.
import "./ledger.test.mjs";
// The account layer's writes against a worker stopped half way and a second
// request landing in between: trial, gift codes, revokes, links, sign-in, sweep.
import "./d1-atomicity.test.mjs";
// Every call out (email, Google's keys) carries a deadline, so a provider
// that hangs cannot hold a sign-in open.
import "./outbound-deadlines.test.mjs";
// The ledger's edges: validation chunks and D1's parameter limit, TTLs,
// expired rows and tombstones, and the backoff between attempts.
import "./ledger-boundaries.test.mjs";
// Every rail (Stripe, Creem, Mercado Pago) on the D1 ledger while KV refuses
// writes, every route that reads what they wrote, and the health flag's copy in KV.
import "./d1-rails.test.mjs";
// Gift codes, grants and the trial at their edges: one code among several, a
// race mid-write, a long note, a D1 error.
import "./grants-edges.test.mjs";
// Sign-in through the router: refused codes write nothing, the fifth try,
// two tabs, failed reads, session length, and what the admin sweep answers.
import "./sign-in-edges.test.mjs";
// Housekeeping: what the sweep keeps, how much one run does, the schema memo,
// and the deadline each call out really gets.
import "./housekeeping-edges.test.mjs";
// The red-team round of 18 November 2026 on the payment rails: an unsigned
// webhook that raised the write alarm, Mercado Pago receipt numbers that were
// claim keys, Creem metadata and Stripe checkouts that named a plan they had
// no right to, and the Mercado Pago manifest's own data.id.
import "./payment-rails-redteam.test.mjs";
// The block of addresses a throttle counts one caller by: IPv4 itself, IPv6
// by /56, and an IPv4-mapped address as the IPv4 address it maps.
import "./address-block.test.mjs";
// Which account a sign-in reaches (Google's sub before the email), a switched-
// off account refused before any session or licence, and nosniff on every
// answer (red team 2026-11-18, AUTHN-1/2/7).
import "./sign-in-identity.test.mjs";
// Checkouts the worker opens for a signed-in account, bound to it by the
// request_id it chose, so a purchase reaches every device from the webhook
// alone (VG-83), and the billing portal a subscriber cancels from.
import "./checkout-bound.test.mjs";

// VG-84: Mercado Pago entitles for money that arrived, not for an authorised
// mandate, and a turned-down instalment ends Pro with the month paid for.
import "./mp-paid-first.test.mjs";

// Euros for the European Union, dollars elsewhere (VG-85): the currency a
// checkout is charged in, and the euro products in the allow-list and health.
import "./checkout-currency.test.mjs";

// Red team round 2 on the worker: Creem's subscription.expired is a renewal
// being retried, not an ending (truth-1), and one test of an open subscription
// behind both the checkout guard and /v1/me's billingRails (money-3, states-1,
// money-7).
import "./rt2-creem-expired.test.mjs";
import "./rt2-open-subscription.test.mjs";
// A refund or chargeback that embeds a subscription Creem already cancelled
// ends it here too (verification of money-3).
import "./rt2-creem-reversal.test.mjs";

// Two webhooks for one subscription at once, or out of order: the race forced
// on all three rails on D1 and on KV, and the two clocks the stale check was
// handed wrong (a refund's; a Mercado Pago charge's last edit). 2026-11-25.
import "./webhook-order.test.mjs";
// The debt's own key beside the record on KV, so the race cannot lose the
// debt a cancellation is judged by (VG-121): who writes it, what it keeps,
// what a read takes from it, and the cut a late debt leaves in what is stored.
import "./owed-key.test.mjs";

// A Creem event resent by hand from the dashboard carries a new id and a new
// created_at and the object it sent the first time: dated by the object's own
// time, it no longer outranks what happened since (VG-115), and a resent
// checkout no longer counts a fresh month from the day it was pressed (VG-116).
import "./creem-resend-snapshot.test.mjs";
import "./creem-resend-checkout.test.mjs";
// A subscription cancelled while it was not paid up keeps none of the unpaid
// period, whatever order the cancellation and its dunning are processed in
// (VG-100), and a second cancellation snapshot does not hand it back (VG-120).
import "./cancel-while-past-due.test.mjs";
// An invoice or a subscription's charge is money, not the subscription's
// status: an unpaid Stripe subscription stays unpaid after a declined attempt
// or an older invoice paid, and a cancelled Mercado Pago preapproval stays
// cancelled after a late charge, which still buys its month (VG-103).
import "./money-not-status.test.mjs";
// A refund or a dispute of the payment that bought a period ends it unless a
// later payment for the rest is known, and waits at 402 for that payment
// while the subscription is open; a trial's 0 USD invoice is no money; every
// payment whose money went back is remembered (VG-132, VG-133, VG-100).
import "./refund-evidence.test.mjs";
// A payment processed after a refund cut the period claims only the period
// it paid for, so the payment that bought the rest still claims it and its
// own refund ends it, on Stripe (monthly, yearly, a trial) and on Creem; and
// a Creem reversal of another payment than the period's buyer is an older
// month's even when the record holds no fact of it, as on every record
// `main` wrote (VG-132, VG-134, the red teams of rounds 8 and 9).
import "./restored-buyer.test.mjs";
import "./restored-buyer-yearly.test.mjs";
import "./restored-buyer-trial.test.mjs";
import "./creem-restored-buyer.test.mjs";
import "./creem-unheard-reversal.test.mjs";
// A Stripe invoice whose total is 0 or below bought the period only when the
// subscription's own line is priced: a trial added with prorations on is no
// money, a switch zeroed by a negative invoice item is the seller's gift
// (VG-133, round 8's red team).
import "./stripe-negative-total.test.mjs";
// A renewal is never a trial's invoice: a subscriber the seller moved to a
// free price keeps the free month after month one's refund (VG-133, round 9's
// red team).
import "./stripe-free-renewal.test.mjs";
// Open, pinned as `todo` with their controls: paused collection and a coupon
// on a proration line on Stripe (VG-136); on Creem a reversal read by its
// transaction id, not by the period that transaction paid for (VG-137), and a
// wait at 402 for a payment whose money already went back (VG-138); a
// proration processed after a refund made inside its period claims that
// period (VG-139).
import "./stripe-zero-total-open.test.mjs";
import "./creem-reversal-period.test.mjs";
import "./proration-after-refund-open.test.mjs";
// Open from round 9's red team, pinned the same way: a dispute of a payment
// whose fact the log trimmed counts a month from its own moment (VG-160), and
// money back on a month paid in its last week or later ends the next month,
// which credit paid (VG-161).
import "./stripe-dispute-trimmed-open.test.mjs";
import "./stripe-late-month-credit-open.test.mjs";
// issue60: overlapping checkouts for one account make one payable checkout,
// forced by parking the first request inside its call to Creem; and the
// attempt's states (pending, resumed, completing, superseded, crashed).
import "./checkout-attempt.test.mjs";
// issue61: holding a licence is Pro access, not the payer's billing portal;
// the payer's proof takes a copied licence back, with an audit row.
import "./billing-authority.test.mjs";
// The daily reconciliation against Creem and Mercado Pago (VG-150): each
// check both ways, the webhook dropped (a finding) and delivered (none), the
// alarm, its acknowledgement and resolution; and revenue from the server
// (VG-151): immutable rows, 440 forged browser events that move nothing, and
// Wilson intervals checked against published values. docs/68.
import "./reconcile.test.mjs";
import "./revenue.test.mjs";
// The 30-second cache in front of the public ?probe=1 (src/probe-cache.js):
// a repeat call spends no binding, and a failure is reported once the window ends.
import "./probe-cache.test.mjs";
// The admin safeguards copied from PyArcana (docs/76): a Google sign-in under
// 12 hours for admin work, a rate limit, reasons, one gift per key, deferred
// gifts, switching an account off, and the audit log.
import "./admin-safety.test.mjs";
import "./body-stream-cap.test.mjs";
