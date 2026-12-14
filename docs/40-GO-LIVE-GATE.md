# The go-live gate — what is built and off, and the order to switch it on

Deployment update (2026-11-25): [current service ownership/recovery evidence](53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md)
supersedes older account/deploy assumptions below. Use `./wrangler.sh --plan`
for existing-worker updates; it deploys an events-off stage unless analytics
are explicitly enabled. A separate-account replica does not migrate existing
data or authorize frontend cutover. Outstanding human/device/payment gates
remain open.

Everything on this branch is finished and switched off. That is deliberate:
several of the steps below start costing money, or start taking it from other
people, the moment they are on, and a few of them cannot be quietly undone.

This page is the gate. It is the one page to read when you are ready to turn
any of it on, and it answers four things for every step: **what it costs**,
**what only you can do**, **what proves it worked**, and **how to undo it**.

Nothing here needs to be done in one sitting. The order is chosen so that
every step is safe to stop after.

> **The one rule.** No step below is reversible by deleting a file. A payment
> taken is a payment you owe a service for; an address emailed is an address
> emailed; a product listed on a merchant of record is a listing somebody can
> buy from. Undo columns say what is actually possible, not what would be
> convenient.

---

## 0. Where this is right now

| Thing | State today | Where the switch is |
|-------|-------------|---------------------|
| The site | Live on GitHub Pages, free tier | `main` → Pages |
| Licence verification | **On.** The worker signs, the site verifies | `js/billing-config.js` `verification` |
| Accounts and sign-in | **Google only.** Email codes need a provider | `EMAIL_PROVIDER` + its API key |
| Saved progress across devices | **On**, for signed-in accounts | needs `DB`, which is bound |
| The free trial | **On**, 7 days, one per account ever | `TRIAL_DAYS` |
| Gifted and comp months | **On**, admin panel | `ADMIN_EMAILS` |
| Problem reports | **On** | `REPORTS_ENABLED` |
| Anonymous usage events | **On** in the file, **off** for the first of the two deploys | `EVENTS_ENABLED` |
| Checkout — Peru | **Closed.** No Mercado Pago link, no secret | `js/billing-config.js` links + `MP_*` |
| Checkout — rest of world | **Closed.** Built and switched off: `apiCheckout` is `false`, and the worker has no `CREEM_API_KEY` or product ids | `js/billing-config.js` `providers.creem.apiCheckout` + `CREEM_*` |
| Checkout — Stripe | **Closed, and staying closed.** A Peru-registered seller cannot hold a Stripe merchant account | kept in code for a company abroad |
| The trial-length A/B test | **Off** | `TRIAL_LEN_EXPERIMENT` |
| The other six A/B tests | **Off** | `js/experiments-config.js` |
| Ads / affiliate cards | **Off**, and every partner link is empty. There is now a free `preview` mode for deciding, step 9a | `js/ads-config.js` `adsEnabled` + `mode` |
| Demo unlock | **Off**, and must stay off in anything public | `js/billing-config.js` `demoUnlockEnabled` |
| Health probe | **On**, and public: `/v1/health?probe=1` reads D1 and KV and answers 503 if either refuses | nothing to switch |
| The alarm that tells you it failed | **Off.** Two repository variables arm it, and it cannot run at all until this branch is on `main`: GitHub schedules nothing off the default branch | `.github/workflows/health-ping.yml`, `docs/43-WHEN-IT-BREAKS.md` §4.1 |
| Terms page | Live, with three placeholders in it | `terms.html` |
| Libro de Reclamaciones | **Built and off.** The page works and keeps each Hoja on screen; filing needs the provider's details, `COMPLAINTS_KEY` and the email provider (docs/70 §6) | `LIBRO_PROVIDER_*`, `COMPLAINTS_KEY`, provider block in `libro-de-reclamaciones.html` |

Two of those rows are the whole of why this page exists: **checkout is closed
on both rails that could actually work**, and the thing that opens it is an
account only you can create.

---

## 1. The gate, in order

### Step 1 — Redeploy the worker. Cost: nothing.

The report window and the Pro-holders list answer nothing until the worker
carries this branch's code. Nothing about this step takes money or sends
anything to anybody.

```bash
workers/entitlements/scripts/redeploy.sh --check   # read-only: what is live now
workers/entitlements/scripts/redeploy.sh           # the two deploys
```

**Only you can do this** — it needs your Cloudflare sign-in, on your own
machine. Do not paste a Cloudflare API token into a chat; the script prompts
for what it needs with the characters hidden.

**It is two deploys, not one, and the order matters.** The first goes up with
`--var EVENTS_ENABLED:false`. Storing anonymous events is the only thing in
this worker that writes a database row per visitor action, and Cloudflare has
enforced free D1's ceiling of 100,000 rows written per day since 1 September
2026 — past it *every* query fails until midnight UTC, which takes sign-in,
gifts and progress saving down with the statistics. So the new code goes up
with that off, you prove it healthy, and then a plain deploy turns statistics
back on.

**What proves it worked:** the script gates each deploy on the worker's own
`/v1/health` and refuses to continue on a bad answer. Afterwards the admin
page stops saying *redeploy the worker* in the two places it says it now, and
*Lo que nos cuenta la gente* and *Quién tiene Pro* both answer.

**Undo:** `wrangler rollback` to the version id the script writes down before
each deploy. Cloudflare keeps the last 100 versions. There is no migration to
unwind: the schema is one idempotent list applied on the first request that
needs it.

### Step 2 — Fill in the three values in `terms.html`. Cost: nothing.

A card network and both payment services require a terms page before a
recurring charge, and Peru's consumer law requires the cancellation route to
be as easy as the sign-up. The page is written; three things in it are mine to
guess and yours to state:

1. **The seller's legal name.** Your own name until a company exists.
2. **A contact address for cancellations and refunds.** It currently points at
   the GitHub repository, which is not a lawful cancellation route for a paid
   subscription: Peru's Code art. 24.4 (added by DL 1729, 2026) wants complaint
   routes that are accessible and cost nothing needless, and art. 47.c the
   right to leave by the means used to sign up. An email address you will
   read is enough. `tests/terms-page.spec.js` turns red if step 5's commit
   lands while the terms still send a canceller to the repository, and the
   same goes for `privacy.html`'s rights requests (the deploy-readiness
   thread's finding D3-02).
3. **The refund window.** The page says 14 days. Say if you want another number.

**The cancelling section is already fixed** (VG-86, 2026-11-21). It names
four routes: the in-app button «Gestionar o cancelar suscripción», the link in
Creem's own emails, the subscriptions page of the payer's Mercado Pago
account, and the contact address in point 2. It also names Creem (Armitage
Labs OÜ, Estonia) as the merchant of record, with its buyer terms linked.
Creem's review asks for a **branded support address** (on your own domain,
not a webmail one) answered within 3 business days, so point 2 should be that
address. The trial is still worded as "7 days" in both halves; step 8's test
gives half of new accounts 14.

**Undo:** it is a committed file. Edit and push.

### Step 3 — Open the Creem account. Cost: nothing to open; 3.9% + $0.40 per sale.

This is the step the international half of the product has been waiting for.
Creem is a **merchant of record**: it sells to the customer in its own name,
charges and remits the tax, and pays you. That is why it is the choice — a
merchant of record needs no company in the customer's country, and Peru is not
a country Stripe will take as a seller.

**Before you apply, because a Creem rejection is final** (the full case is
`docs/48-WORLDWIDE-SUBSCRIPTIONS.md`):

1. **Your own domain, on a host that allows selling.** Creem's review
   refuses free hosting subdomains (`*.github.io`, `*.vercel.app`,
   `*.netlify.app`, and so `*.pages.dev` too). A domain pointed at GitHub
   Pages does not settle it: GitHub's Pages limits say Pages is not to be
   used to run an online business, an e-commerce site or commercial software
   as a service. So move the site to Cloudflare Pages on the domain you own.
   A custom domain on this repository would also 301 every old
   `/vocal-singing-training/` path, to `http://` until HTTPS is enforced,
   which leaves no old page to carry saved practice across. Then change
   `SITE_ORIGIN` in `wrangler.toml` and the Google sign-in origins to match,
   and redeploy. They must match exactly, or every token fails its audience
   check, and the worker builds Creem's return address from `SITE_ORIGIN`
   (`workers/entitlements/src/checkout.js`). Create the Creem products and
   the webhook only after the move, so no address Creem holds is the old
   one.
   There is a second reason, a security one. Every GitHub Pages site of the
   account is served from the one origin `https://pillb.github.io`, the
   user-site repository's page included, and an origin is the browser's only
   wall: any page on it can read this app's storage, the sign-in session
   (`vt_account_session_v1`) among it. The worker cannot tell them apart
   either, because `SITE_ORIGIN` cannot name a path. The deploy-readiness
   review found that page loading a third-party script with no integrity
   check and no Content Security Policy. A domain of its own gives the app
   an origin nobody else's page shares.
   Progress saved in this browser stays with the old origin. The
   deploy-readiness thread has a tested design for carrying it across (a
   bridge page on the old origin, opened as a popup, that hands an
   allow-listed copy to the new one; credentials never travel). At the
   cutover the worker also revokes every session made before it, and the
   old origin comes off Google's authorized origins.
2. **A support address on that domain**, and step 2's three values filled in.
3. **A RUC, or the contador's word that you need none.** Creem's Merchant
   Terms 3.4.9 require being registered as a business or as self-employed.
4. **Ask Creem support how payouts reach a Peruvian bank.** A bank payout
   costs $7 or 1%, with a $50 minimum; the route into Peru is unconfirmed.
5. **Turn Cloudflare's Bot Fight Mode off** on the worker's zone, if it is
   on. It can block both Creem's webhooks and its reviewers.
6. **A virtual Libro de Reclamaciones, before the first charge.** Checked
   against the primary sources by the deploy-readiness thread
   (`/mnt/project-files/readiness-2026-11-21/legal/legal.md`, D3-11; not
   legal advice). A *proveedor virtual* is a supplier **with a RUC** that
   sells through a website (DS 011-2011-PCM art. 3.6, as amended by DS
   006-2014-PCM), a natural person included, and it must link a virtual
   complaints book from its home page (art. 9). The link opens the form with
   no sign-in; each complaint is answered within 15 working days and kept 2
   years. A missing book is a *leve* infraction, up to 50 UIT, capped at 10%
   of the prior year's sales for a microenterprise. The cheapest route is
   INDECOPI's free "Tu Libro de Reclamaciones" (consumidor.indecopi.gob.pe/tulibro).
   Whether Creem, as merchant of record, carries this on the card rail is
   open; the Mercado Pago rail is yours either way.
   **Built (2026-12-07), and off until you give it four things:** the
   provider's name, RUC and address in `wrangler.toml` and the page's
   provider block, a complaints email on the page, the `COMPLAINTS_KEY`
   secret (kept offline too), and step 7's email provider for the
   consumer's copy. The checklist, and why each is needed, is
   [docs/70](70-LIBRO-DE-RECLAMACIONES.md) section 6. A test fails while
   anything is on sale and the provider is still pending.
7. **Create the products with `tax_mode: "inclusive"`, explicitly.** Creem's
   field has no documented default. A Peruvian paying by card is presumed a
   Peruvian user of a foreign digital service (DL 1623, 2024), so Creem may
   add 18% IGV; on a tax-exclusive product US$ 7.99 becomes about US$ 9.43,
   against Code art. 4.1's all-in price and the terms' own promise.

**Only you can do this.** Create the account as an individual, then create
**four products**, because Creem has no single link that offers both
intervals and a product has one currency (VG-85, decided 2026-11-22):

| Product | Price | Who is charged it |
|---|---|---|
| Pro monthly, US$ | US$ 7.99 | everyone outside the 27 EU states |
| Pro yearly, US$ | US$ 49 | everyone outside the 27 EU states |
| Pro monthly, € | €7.99 | the 27 EU states |
| Pro yearly, € | €49 | the 27 EU states |

**Every one of the four with `tax_mode: "inclusive"`** (item 7), so the price
the page shows is the price the buyer pays: in the EU the VAT comes out of
the €7.99, it is not added to it (`docs/35-PRICING.md`, *Euros in the European
Union*). Set the store to **cancel at the end of the period**.

Checkouts opened through the worker (step 5) carry their own return address,
built from `SITE_ORIGIN`, so the product's own return URL matters only to the
pasted-link fallback for a browser that cannot sign in (VG-88). Give each
product one anyway, on your own domain, that tells the site it is a return:

```text
https://pillb.github.io/vocal-singing-training/?billing=success&provider=creem&plan=pro_monthly
https://pillb.github.io/vocal-singing-training/?billing=success&provider=creem&plan=pro_yearly
```

Creem appends `checkout_id` and six other parameters to it (docs.creem.io,
*Return URL*); the site claims the purchase under that `checkout_id` and then
removes all of them from the address. Without `billing=success` the page does
not know it is a return, nothing is claimed, and the buyer waits until they
sign in for Pro to arrive.

Then six values, none of which belong in a chat message:

```bash
# in workers/entitlements/wrangler.toml — public, so ids only, never secrets
CREEM_PRODUCT_PRO_MONTHLY     = "prod_…"   # US$ 7.99
CREEM_PRODUCT_PRO_YEARLY      = "prod_…"   # US$ 49
CREEM_PRODUCT_PRO_MONTHLY_EUR = "prod_…"   # €7.99
CREEM_PRODUCT_PRO_YEARLY_EUR  = "prod_…"   # €49
CREEM_ALLOW_TEST_MODE         = "true"    # while you test; see step 4

# in your terminal, on your machine
wrangler secret put CREEM_WEBHOOK_SECRET
wrangler secret put CREEM_API_KEY          # a creem_test_… key while you test
```

A `creem_test_` key sends the worker's calls to Creem's test API
(`test-api.creem.io`) by itself; a live key goes to `api.creem.io`. Swap the
key, not the code, when you go live.

Point Creem's webhook (Dashboard → Developers → Webhook) at
`https://<your-worker-host>/v1/webhooks/creem` and subscribe the ten events
listed in `workers/entitlements/README.md` under *Creem*.

Filling any product id in also makes the four an **allow-list**: anything else
ever sold from the same Creem account cannot become Pro. That is the point,
and the cost of it is a product you add in Creem and forget here, which is
then refused — add the id and redeploy. Naming a plan in metadata is no way
around it on this rail: a Creem payment link takes `?metadata[plan]=…` from
whoever opens it, so the worker reads metadata only for a product the list
does not refuse.

**Worth applying to Polar at the same time.** It is the second candidate in
VG-19 and the code shape is identical; whichever answers first can be the rail.

**What proves it worked:** `/v1/health` reports `creemConfigured: true`,
`creemCheckoutConfigured: true` (key, webhook secret, database and a product),
`creemEurConfigured: true` (the same, plus both euro products) and
`creemPortalConfigured: true` (what the cancel button needs). Until
`creemEurConfigured` is true the page shows a European the US$ price, because
that is what the worker would charge them; it never shows € it cannot charge.

**Undo:** remove the secret and the product ids, redeploy. Any subscription
already sold keeps charging in Creem until it is cancelled there — that is the
part that is not undone by a deploy.

### Step 4 — Buy it yourself, in test mode. Cost: nothing.

Do not let the first real purchase be the first purchase. With
`CREEM_ALLOW_TEST_MODE = "true"` from step 3, a Creem test-mode purchase
drives the whole path — checkout, webhook, licence, the browser believing it —
without money moving.

**The in-app checkout can only be walked on the live site with step 5's
switch on.** The shipped config keeps `apiCheckout` off and is frozen once the
page loads, so no console line turns it on, and the worker answers only its
one `SITE_ORIGIN`, so a copy served from your own machine cannot reach it.
So steps 4 and 5 are one sitting, in this order:

1. The worker holds the **test** key (`creem_test_…`), the test product ids,
   and `CREEM_ALLOW_TEST_MODE = "true"`. `/v1/health` says
   `"creemKeyMode": "test"`.
2. Push step 5's commit (`apiCheckout = true`). Creem's test checkout shows a
   test-mode banner and takes only test cards, so no real money can move.
3. Walk all of it: sign in, buy monthly, see Pro arrive; refund it in Creem's
   dashboard and see Pro end; buy yearly; cancel and see the period you paid
   for survive to its end, using the in-app «Gestionar o cancelar
   suscripción» button, which is the route Creem's review checks. Once, start
   the purchase signed out in a fresh tab: the panel asks you to sign in
   first, and after signing in the purchase lands on the account. The address
   bar should end as the plain site address with no `checkout_id` or
   `signature` left in it. Once, buy with a Peruvian billing address and a
   Peruvian test card, and check that the total Creem charges is the price
   the page showed: only a purchase settles whether `tax_mode` holds for
   Peru (step 3, item 7). Once more, from a browser set to Spain (the page
   shows 7,99 €), buy monthly with a Spanish or other EU billing address:
   Creem's checkout and its receipt must total **€7.99**, VAT included. If
   the total is higher, the euro product is tax-exclusive; fix it in Creem
   before anything else.
4. **Refund every test purchase in Creem's test-mode dashboard,** yours and
   any you did not make, *before* the next step. While this window is open,
   anyone who finds the site can take Pro with a test card. A refund ends Pro
   at once (a cancel keeps it to the end of the month paid for), and it only
   reaches the worker while test events are still accepted.
5. Swap to live, and redeploy. Creem keeps test mode and live mode apart:
   products, webhooks and their signing secrets made in one do not exist in
   the other, so every one of these is needed:
   - In Creem's dashboard with test mode **off**, create the four live
     products the same way as in step 3 (US$ 7.99, US$ 49, €7.99 and €49,
     every one with `tax_mode` `"inclusive"`, cancel at the end of the
     period), and put all four ids in `wrangler.toml`. Forget the two euro
     ones and Europe is quietly sold in dollars (health says
     `creemEurConfigured: false`); paste a test id and every euro checkout
     fails.
   - In the same live dashboard, register
     `https://<your-worker>/v1/webhooks/creem` with the same events as in
     step 3, then `wrangler secret put CREEM_WEBHOOK_SECRET` with **that
     registration's** signing secret. Creem gives each registration its own
     secret, so the test one refuses every live event.
   - `wrangler secret put CREEM_API_KEY` with the **live** key, and
     `CREEM_ALLOW_TEST_MODE = "false"`.
6. **What proves it:** one real purchase of the monthly plan, made by you on
   the live site, that shows Pro arriving, then refunded at once in Creem's
   live dashboard, and Pro ending. `/v1/health` saying
   `"creemKeyMode": "live"` is necessary but not enough. It reads the API key
   only, and it cannot see a webhook that was never registered live or a
   secret left on the test value. Either one means every real buyer is
   charged and never gets Pro. The refund gives the money back, but Creem
   may keep its own fee on it, so this proof can cost under a dollar. A
   worker left on the test key fails the other way: its checkouts take test
   cards from real buyers.

If you would rather not open that window, the alternative is a second,
staging worker (an `[env.staging]` section in `wrangler.toml`, with its own
D1 and `SITE_ORIGIN = "http://127.0.0.1:8765"`), a local copy of the site
pointed at it, and a tunnel so Creem's webhooks reach it. That is an afternoon of
setup to avoid an hour of exposure on a site nobody has found yet, so it is
not the recommendation.

**Then set `CREEM_ALLOW_TEST_MODE` back to `"false"` and redeploy.** A test
purchase moves no money, so while that flag is on, anyone who can make Creem
fire a test event at the worker gets the paid tier for nothing. The worker
defaults to refusing those events for exactly this reason, and the flag exists
only for this step.

**What proves you put it back:** `/v1/health` does not report this flag, so
check `wrangler.toml` and the deploy. It does report `creemKeyMode`, which must
read `"live"` once you are done. This is the one step on this page whose
undo is the step itself — treat it as unfinished until the flag is `"false"`.

### Step 5 — Switch the Creem checkout on. Cost: this is the gate.

**Before this step, close VG-108** (docs/VALUE-GAP-REGISTRY.md): an open tab's
licence goes stale after its 72-hour token, and a paying subscriber then reads
"Pago aún sin confirmar" or "Pro en espera" until they reload. Before pasting
any Creem link for browsers that cannot sign in, check that VG-110's fix is in
main (fixed 2026-12-07 on `claude/project-thread-p0mcwv`): before it, a buyer
with no account who already held a licence had the new purchase dropped.

```js
// js/billing-config.js
providers.creem.apiCheckout = true
```

With it on, the Subscribe button asks the worker (`POST /v1/me/checkout`) to
open a Creem checkout for the signed-in account, and the purchase is bound to
that account inside Creem's webhook, in the currency the card showed. Pasted
links (`providers.creem.links`, and `providers.creem.linksEur` for the two
euro products) are optional: they are only the way to pay for a browser that
cannot sign in at all (VG-88). Without `linksEur`, a European whose browser
cannot sign in is offered no link rather than a dollar link under a euro
price. Each pasted link must sell the product whose id is in `wrangler.toml`
for that plan and currency: once any id is set the webhook admits only those,
so a euro link for a product missing from `CREEM_PRODUCT_PRO_*_EUR` takes the
money and never makes the buyer Pro. `tests/node/creem-products.test.mjs`
fails on any such link.

**This is the commit that makes the product sellable.** Before it, the pricing
panel says nothing is on sale; after it, a stranger can pay. Everything in
steps 1 to 4 exists so that this commit is boring.

> **The fault that stood here is fixed, and so is the decision.**
>
> - **VG-83 (P0), fixed 2026-11-21.** A buyer whose webhook arrived after the
>   page's one link attempt lost the Pro they paid for. The worker now binds
>   the checkout to the account before payment and links it inside the
>   webhook, and the browser keeps retrying a pending link.
> - **VG-85 (decided 2026-11-22).** Creem charges euros in the 27 EU states
>   (€7.99 a month, €49 a year, VAT included) and US$ everywhere else; Peru
>   keeps Mercado Pago in soles. The page shows € only when it can charge €:
>   with this switch on, when `/v1/health` says `creemEurConfigured: true`;
>   with pasted links, when `providers.creem.linksEur` holds the euro links.
>   Otherwise a European sees, and pays, US$.
> - **The terms state the Union's price (2026-11-23).** Both halves of
>   `terms.html` now give the card price in the European Union, 7,99 € a
>   month or 49 € a year (€7.99 / €49 in English), in euros, VAT included,
>   beside the Mercado Pago price in soles and the Creem price in US$.
>   `tests/pricing-markets.spec.js` ("the terms' price for the Union is the
>   dialog's") keeps each half equal to what the dialog shows in Spain.

The site's own validation refuses anything that is not an allowed checkout
host, so a mistyped link fails closed rather than sending somebody somewhere
else. A test fails if the terms page still claims nothing is on sale once a
link exists.

**Undo:** set `apiCheckout` back to `false` (and remove any links) and push.
Pages serves the new build in a minute or two. Subscriptions already sold keep
charging in Creem, and the cancel button keeps working for them; see step 3's
undo.

### Step 6 — Mercado Pago Perú, for Peru. Cost: per transaction.

**Before pasting a Mercado Pago link, close VG-109 and VG-112**
(docs/VALUE-GAP-REGISTRY.md): a stale tab, or a missing account snapshot,
offers "Suscribirse" to someone already subscribed, and on a pasted link that
press starts a second subscription. Creem's worker checkout refuses it; a
pasted Mercado Pago link has nothing that does.

A Mercado Pago seller account belongs to one country, and this one is
Peruvian: its plans charge soles, and a buyer needs a Peruvian Mercado Pago
account or card. So Argentina, Chile, Colombia and Mexico buy on Creem, in
US$, until there is a seller account in their country.

Peruvian issuers approve roughly 70–90% of locally acquired charges against
30–50% acquired abroad, which is why this rail exists alongside Creem rather
than instead of it: for a Peruvian buyer it is the difference between a sale
and a declined card.

**Only you can do this**, and it is the one step on this page with real
paperwork in front of it — a Mercado Pago account that can take subscriptions
wants your RUC. `docs/34-PERU-OPERATOR-RUNBOOK.md` stages 4 to 5 are that
paperwork, including which régimen, what the contador costs monthly, and the
registrations nobody mentions.

```bash
wrangler secret put MP_WEBHOOK_SECRET
wrangler secret put MP_ACCESS_TOKEN
```

Then the preapproval link into `js/billing-config.js`, exactly as step 5.

> **VG-84 is fixed (2026-11-21, reviewed 2026-11-22), and it changes what you
> set up here.** The worker grants Pro for an approved charge, not for an
> authorised card, and each charge buys one month (31 days) or one year from
> when it went through, whatever the subscription's next charge date says.
> When that runs out with no new charge, Pro stops while Mercado Pago retries,
> as the terms say, and the browser keeps the licence (402), so Pro comes back
> when a charge goes through. So:
>
> - **Put the two `MP_*` secrets only on a worker deployed from this branch
>   or later (step 1).** A worker from before VG-84 that held them stored
>   Mercado Pago licences with no `paid` field, and the first subscription
>   notice after the upgrade marks such a licence unpaid (202) until the
>   next approved charge. Its stored data cannot tell an approved charge
>   from an instalment Mercado Pago gave up on (it read an invoice's
>   "processed", "collected or exceeded retries", as paid), so no automatic
>   repair is safe. If the secrets were ever set on an older worker, first
>   list the `lic:` records with `provider` "mercadopago" and no `paid`, in
>   the `ENTITLEMENTS` KV and in the D1 ledger, and confirm each against
>   Mercado Pago's authorized payments for its subscription before opening
>   the rail (PR #54 review, 2026-11-23). Today none exist: `/v1/health`
>   says `mercadopagoConfigured: false`.
> - **Subscribe the webhook to "Planes y suscripciones"** (topics
>   `subscription_preapproval` and `subscription_authorized_payment`), and to
>   **"Pagos"** (`payment`) as well. The authorized-payment topic is the one
>   whose link to the subscription (`preapproval_id`) Mercado Pago documents,
>   and it is enough on its own to turn Pro on; the payments API documents no
>   such field, so the `payment` topic only helps if the sandbox shows one
>   (check 2 below). The subscription's own notices carry its plan.
> - **Give the Mercado Pago plan no free trial and no fixed billing day.** The
>   app's trial is the account trial (`TRIAL_DAYS`). A trial on the plan
>   delays the first charge, and the buyer would wait that long for Pro; a
>   fixed billing day may too (Mercado Pago's page on it does not say when the
>   first charge is taken), and is untested here.
>
> Before you switch the rail on, in the sandbox: **(1)** time the first charge
> of a subscription bought through the plan checkout link. "About an hour" is
> what Mercado Pago documents for subscriptions without a plan; the page tells
> the buyer that, and says to reopen the app or press «Comprobar mi pago».
> **(2)** Read a subscription charge on the `payment` topic and note which
> field names its preapproval. Details, sources and trade-offs are in the
> registry row.

**What proves it worked:** `/v1/health` reports `mercadopagoConfigured: true`.
Until it does, the site refuses to send a Peruvian buyer down this rail at all,
rather than taking money it cannot turn into a licence.

**Undo:** as step 3. The subscriptions are Mercado Pago's, not ours.

### Step 7 — Email sign-in. Cost: free to a few thousand a month, then money.

Today the only way in is Google. That is fine and it is not enough: plenty of
people do not want to use a Google account for a singing app, and on a shared
family phone it signs them in as somebody else.

**Only you can do this:** create a Resend, Brevo or MailerSend account, verify
a sending domain, then:

```bash
wrangler secret put RESEND_API_KEY     # or BREVO_API_KEY / MAILERSEND_API_KEY
# and in wrangler.toml: EMAIL_PROVIDER = "resend", EMAIL_FROM = "…"
```

With `EMAIL_PROVIDER` empty the worker **disables** email sign-in rather than
accepting an address and silently dropping the code, which is the failure that
looks like the product being broken.

**What proves it worked:** the account panel offers an address field, and a
code arrives. `/v1/auth/methods` is what the page reads.

**And name the provider on the privacy page** in the same commit: it
receives every address that asks for a code. That is two sentences in each
half (Spanish and English), four edits in all:

1. The list of who receives what, which ends "Nadie más recibe nada" /
   "Nobody else receives anything": add the provider (Resend, Brevo or
   MailerSend) before that last line.
2. The account section's sentence on who receives your email, "Solo lo
   reciben quienes lo necesitan para darte el servicio…" / "Only those who
   need it to provide the service receive it…": add the provider beside
   Creem, for example "y tu correo va a Resend cada vez que pides un código"
   / "and your email address goes to Resend each time you ask for a code".

`tests/rt2-p2-privacy-recipients.spec.js` reads `EMAIL_PROVIDER` from
`workers/entitlements/wrangler.toml` and fails while either sentence, in
either half, does not name it. `tests/node/privacy-rails.test.mjs` checks
the payment rails.

**Undo:** clear `EMAIL_PROVIDER`, redeploy. Addresses already stored stay
stored; the privacy page says what is kept and the nightly cron sweeps codes
and sessions.

### Step 8 — Statistics, and then an A/B test. Cost: database rows.

`EVENTS_ENABLED` is already `"true"` in the file and gets turned back on by the
second of step 1's two deploys. That is all the usage statistics need.

**Do not switch the trial-length test on yet.** `TRIAL_LEN_EXPERIMENT` gives
half of your accounts fourteen free days instead of seven, and
`docs/38-AB-TESTING.md` says plainly what it can and cannot measure: 432
accounts per arm would be needed for conversion to *double*, about 2,200 per
arm for a believable 5% → 7%, and in the only large randomised test of trial
length that exists (arXiv:2006.13420, about 51,000 accounts in each of its 7-
and 14-day arms) fourteen days was no better than thirty. That test never
compared seven with fourteen; seeing the gap its own counts imply would need
about 136,000 accounts per arm. At a few hundred users this spends Pro and
returns noise.

**Before switching anything here on, read VG-89** in
`docs/VALUE-GAP-REGISTRY.md`: the events cap counts events while D1 bills
rows, the layouts panel can spend a day's D1 reads in one press of "180", and
an idle tab reports time indefinitely. None of them costs money on the free
plan; each of them can make sign-in refuse until midnight UTC.

**Undo:** `EVENTS_ENABLED = "false"`, or a one-off
`wrangler deploy --var EVENTS_ENABLED:false`, which the next plain deploy
reverses. The nightly cron deletes events older than 180 days, which the
privacy page promises.

### Step 9 — Ads. Cost: nothing in money; something in trust.

`js/ads-config.js` ships with `adsEnabled: false` and every partner link
empty. The strategy is in `docs/19-AD-MONETIZATION-ORCHESTRATION.md` and its
first line is the recommendation: **leave this off while Pro is the thing you
are selling.** Ads on a free tier make the paid tier's "no ads" line true,
which is worth something, but they also make the free tier worse at the moment
you most need people to stay in it.

#### 9a. Look at it first, for free, with no account — two minutes

There is now a mode whose whole purpose is this decision. Locally, not pushed:

```js
// js/ads-config.js
adsEnabled: true,
mode: "preview",
```

```bash
python3 -m http.server 8765   # then open http://127.0.0.1:8765
```

Every slot renders as it would, marked **Vista previa**, with the card's button
deliberately dead and a dashed box showing the footprint an AdSense unit would
take. **No third-party script is loaded, no request is made to anybody, no
AdSense account is needed, and nothing is recorded as an impression** — a
preview is not an advertisement. It is the only mode that will show you a card
whose partner link is still empty, and it says so on the card.

Look at the home screen and the post-session screen in particular. If the answer
is "this makes the free tier worse", you have it for free and you stop here. Put
both values back before pushing.

#### 9b. If you want the first-party cards (the recommended live mode)

`mode: "native"` renders your own tip cards: no third-party script, nothing from
Google, nothing loaded during practice (enforced in `js/ads.js`, not merely
intended), and a dismiss button on every card.

What only you can do: join whatever partner or affiliate programme you want to
earn from, and paste **its own tracking link** into the matching card's `href`
in `js/ads-config.js`. The `rel="sponsored noopener noreferrer"` and the
disclosure line are applied for you. Three cards ship; `pro-nudge` already works,
because its destination is your own pricing panel.

**A card with no destination is now skipped rather than shown.** So with every
`href` still empty, `mode: "native"` shows nothing at all. That is deliberate and
it is a bug fix: before 4 November 2026, turning `adsEnabled` on — the one switch
this step used to name — rendered a card in the home slot whose button called
nothing and recorded a click for the press. If you want to see those cards before
you have links, that is what 9a is for.

#### 9c. If you want AdSense — the account is not the whole of the work any more

> **Read this first: the site's security policy blocks AdSense today, and the
> fix is a security decision, not a paste.** Every page carries a Content
> Security Policy (`index.html` and the five others, pinned by
> `tests/node/csp-pins.test.mjs`) whose `script-src` allows only this site and
> Google sign-in. With the ids below pasted in, the page adds the AdSense tag,
> the browser refuses it (`script-src-elem …pagead2.googlesyndication.com…`),
> no ad is ever requested, and the slot stays an empty labelled box that is
> neither filled nor marked unfilled — so neither `ad_impression` nor
> `ad_unfilled` is ever counted. Measured on the merge of #26 into `main`.
>
> Google says what it supports, and it is not a list of hosts: *"Because the
> domains that the AdSense ad code uses change over time, we only support
> strict CSP"* — a policy built on a fresh random nonce for every response
> (support.google.com/adsense/answer/16283098). GitHub Pages serves the same
> bytes to everyone and cannot mint a nonce per response, so the policy Google
> supports cannot be served from here. That leaves two honest choices:
>
> - **Stay on `mode: "native"`** (9b), which loads no third-party script and
>   needs no change to the policy. This is the recommendation.
> - **Loosen `script-src` on every page** to what Google's example allows
>   (`'unsafe-inline' 'unsafe-eval' https:` without the nonce that makes it
>   safe), and change the six pages' policy and `EXPECTED` in
>   `tests/node/csp-pins.test.mjs` together. That gives up most of what the
>   policy protects — it exists because sign-in and the licence check run in
>   these pages — and Google warns that policies other than its own "may break
>   without notice". Moving the site to a host that can set a per-response
>   header (a Cloudflare Worker in front of Pages, for example) is the way to
>   have both, and it is a project of its own.

The rest of this step is what the account involves once that is settled:

1. **Open an AdSense account** at `adsense.google.com` and add this site to it.
2. **Let Google review the site.** It decides whether to approve, on criteria
   that are theirs and that change; read AdSense's own getting-started pages
   rather than this one. Nothing in this repository can speed that up.
3. **Create the ad units** once approved — one for the home slot, one for
   history — and note each unit's slot id and your publisher id (`ca-pub-…`).
4. **Paste them in** `js/ads-config.js`:
   ```js
   mode: "adsense",            // or "hybrid": your cards first, AdSense as fill
   adsense: {
     client: "ca-pub-XXXXXXXXXXXXXXXX",
     slots: { home: "1234567890", history: "0987654321" }
   }
   ```
   The publisher id and the slot ids are **public by design** — they ship inside
   the page to every visitor — so they are safe in this repository. There is no
   AdSense secret to keep, which is why this step has no `wrangler secret put`.

Four things to know before you choose this mode, the first a setting to keep and
the other three measured rather than assumed:

- **Keep Auto ads off for this site** (AdSense, Ads, By site). The tag the page
  loads, `adsbygoogle.js?client=ca-pub-…`, is the same tag Auto ads use, and
  Auto ads are switched on in the account, not by the page. With them on,
  Google places its own anchor and vignette ads, and an anchor ad stays at the
  bottom of the screen during a take: that breaks "nunca durante la práctica".
  The page itself only asks for the units it draws, and outside practice
  (`tests/node/promise-guards.test.mjs` checks that every push is an empty
  `{}`). No test can see the account switch, so this line is the guard.

- **Google's script outlives the ads.** A learner who buys Pro part-way through a
  session has the ad unit removed from the page immediately, but
  `adsbygoogle.js` and its globals stay until they navigate or reload. Removing a
  `<script>` tag does not unload a script, so there is no fix for this short of a
  reload the product does not do. `mode: "native"` never loads it at all. The
  test `tests/ads-redteam.spec.js` asserts both halves so the limit stays a
  measurement rather than a surprise.
- **An unfilled unit hides itself**, using the CSS Google itself recommends for
  that case, and our own funnel counts an impression only when Google says the
  unit was `filled` — so `ad_impression` means an ad was actually returned, and
  `ad_unfilled` tells you the difference between "no ad" and "no slot".
- **What AdSense forbids, in its own words**, because two of these are easy to do
  by accident later: hiding ad units (except an unfilled one), letting content
  cover them, overlapping content on mobile, and any change that "artificially
  inflates ad performance".

**Undo:** `adsEnabled: false` and push. On a page already open, that takes effect
on the next reload; nothing persists.

---

## 2. What costs money, and when

| What | When it starts costing | Roughly |
|------|------------------------|---------|
| GitHub Pages | never, at this size | free |
| Cloudflare Workers, KV, D1 | only past the free ceilings, and **past them it refuses rather than slows** | $5/month, and worth paying before the first checkout opens — `docs/43-WHEN-IT-BREAKS.md` §3 has the arithmetic |
| Creem | only on a real sale | 3.9% + $0.40 |
| Mercado Pago Perú | only on a real sale | per their tariff |
| Transactional email | past the free tier | a few thousand emails free |
| The contador | the month you have a RUC | **monthly, forever** — the real recurring cost |
| INDECOPI marca | when you file | one-off |
| The trial-length A/B test | the day you switch it on | in Pro given away, not in cash |

The contador is the one worth noticing: it is the only line that keeps costing
whether or not anybody buys anything. `docs/34-PERU-OPERATOR-RUNBOOK.md` stage
4 has the two questions to put to one, in the words to use.

---

## 3. What is a decision, not a step

These are not blocked on anybody but you, and the code has a stated default
for each until you answer. They are written up with the current behaviour
beside them in `docs/33-ACCOUNTS-AND-PAYMENTS.md`.

1. **How long Pro lasts after a declined renewal.** Today: it ends when the
   period ends, with no grace. A grace period is kinder and costs a few days
   of Pro per failure.
2. **The smallest payment that may buy Pro.** Today: any amount on an allowed
   product. A floor stops a one-sol payment buying a year if a price is ever
   mis-set, and risks refusing somebody who really did pay.
3. **Whether gifted months stack.** Today: they do not — the longest end date
   wins.
4. **Whether to pay Cloudflare the $5 a month.** Today: the free plan, which
   refuses operations past its daily ceilings rather than billing for them.
   The one that binds is KV's 1,000 writes a day, which is about 90 new
   subscribers in a single day — and the day it runs out, Mercado Pago and
   Stripe retry until it resets while **Creem gives up after about an hour, so
   those sales are lost rather than delayed.** On the paid plan the same day
   costs about $0.000055 a subscriber. This one has a deadline the others do
   not: it is worth answering before either checkout opens, not after.
   `docs/43-WHEN-IT-BREAKS.md` is the whole case.

Two of the three carry a failing `todo` test, so the suite names them rather
than letting them be forgotten.

---

## 4. Reopening this thread at the gate

The work above was done in the project thread **"Accounts, payments and
gifted months"**. It is still the thread that knows this code: the payment
identity rules, why each rail behaves as it does, what every switch costs, and
which findings were deliberately left open.

When you are ready for any step on this page, post in that thread and say
which step. For example:

> Step 3 and 4 — I have opened the Creem account, the products are
> `prod_…` and `prod_…`, webhook secret is set. Walk me through testing it.

or

> Step 5 — go. Here are the checkout links.

What it will do, in each case: read the current state of the worker through
`/v1/health` rather than assuming, make the code or config change, run the
suite and the browser tests over what it touched, push, and tell you exactly
what to check on the live site. For anything that takes money or sends
anything to anybody, it will say so before doing it and wait for you.

If that thread is gone by then, the state it would need is all in the
repository: this page, `docs/33-ACCOUNTS-AND-PAYMENTS.md`,
`docs/34-PERU-OPERATOR-RUNBOOK.md`, `docs/35-PRICING.md`,
`docs/38-AB-TESTING.md`, `docs/ADMIN-GUIDE.md`,
`workers/entitlements/README.md`, and `docs/VALUE-GAP-REGISTRY.md` — which is
the one that says what is still open and why each open thing was left.

---

## 5. Things that are deliberately not on this page

- **Switching Stripe on.** A Peru-registered seller cannot hold a Stripe
  merchant account (checked against `stripe.com/global`, 2026-11-03). The
  handler is kept, hardened and unused, for a company outside Peru. There is
  no step that makes it work from here.
- **The demo unlock.** `demoUnlockEnabled` must stay `false` in anything
  public. It is a QA switch, there is a test that it is off, and there is no
  step here that turns it on.
