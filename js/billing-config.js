/**
 * Billing configuration — ready for Stripe (global) + Mercado Pago (Peru/LATAM).
 * Replace placeholder Payment Link URLs with real ones from your dashboards.
 * See docs/10-SUBSCRIPTIONS.md for setup.
 */
(function (global) {
  "use strict";

  /** @type {import('./billing.js').BillingConfig} */
  const CONFIG = {
    /** Product brand shown on pricing */
    productName: "Vocal Studio Pro",
    productNameEs: "Estudio Vocal Pro",
    /**
     * When true, all Pro features unlock without payment (local QA / demo only).
     * Ships **false**: a public build must never hand out the paid tier.
     * Official Payment Links: https://docs.stripe.com/payment-links
     */
    demoUnlockEnabled: false,
    /** Explicit launch preview. Set true only with the reviewed paid/trial release. */
    skillSetsRequirePro: false,
    /**
     * Require session_id (or payment_id) on the ?billing=success return before we
     * even try to claim a license. Cheap first filter; the real check is the
     * signed license issued by workers/entitlements/.
     */
    requireCheckoutSessionId: true,
    /**
     * Server-checked entitlements (see workers/entitlements/ and docs/10-SUBSCRIPTIONS.md).
     *
     * `required: true` means a stored "paid" entitlement only counts when it is
     * backed by a license token this site can verify against `publicKeyJwk`.
     * Forged or copied localStorage no longer grants Pro, and cancellations stop
     * it at the next refresh.
     *
     * Operator setup, all of it done by
     * `workers/entitlements/scripts/setup.sh`:
     *   1. Deploy workers/entitlements/ and put its base URL in `apiBaseUrl`.
     *   2. The script generates the signing key, pushes the private half
     *      straight into a wrangler secret and writes the public half to
     *      workers/entitlements/jwk.public.json; paste that below.
     *   3. Leave `required: true`.
     * Until apiBaseUrl and publicKeyJwk are set, checkout stays closed on purpose —
     * we do not take money we cannot turn into a verifiable entitlement.
     *
     * Both are set now, so a license token can be verified. Checkout is still
     * closed, because no provider has a checkout link yet. Sign-in switches
     * itself on from what the worker answers at /v1/auth/methods — this deploy
     * has a Google client id and no email provider, so Google only — and the
     * panel draws nothing it cannot honour in the browser it is running in.
     */
    verification: {
      /** Base URL of the entitlements worker, e.g. https://entitlements.example.workers.dev */
      apiBaseUrl: "https://vocal-studio-entitlements.vocalstudio-pe.workers.dev",
      /**
       * Public half of the worker's signing key (ECDSA P-256 / ES256 JWK).
       * Public by design: it only verifies signatures, it cannot make them. The
       * private half is a wrangler secret and exists nowhere else.
       */
      publicKeyJwk: {
        kty: "EC",
        crv: "P-256",
        x: "G-6nu_L_-Qpf9-0XD94mO9IAs57laAFWkb7kqYu43Hc",
        y: "RqsjrqxMmiDeX7fbZ90u0s3-hDLIZcENch5L5KP5yyI",
        alg: "ES256",
        use: "sig",
        kid: "k1",
        key_ops: ["verify"]
      },
      /** Token audience; defaults to this site's origin when empty. */
      audience: "",
      /** Ask the worker for a fresh token once a stored one is this old. */
      revalidateHours: 24,
      /** Never grant Pro from an unverified local entitlement. */
      required: true
    },
    /**
     * Free trial days, granted once per browser when the visitor asks for it.
     * The trial is a local entitlement by design (no payment, nothing to verify);
     * `trialRequiresOptIn` keeps it from silently making every visitor Pro.
     */
    freeTrialDays: 7,
    trialRequiresOptIn: true,
    /**
     * Success URL for Stripe Payment Links (Dashboard → after payment):
     * https://pillb.github.io/vocal-singing-training/?billing=success&plan=pro_monthly&provider=stripe&session_id={CHECKOUT_SESSION_ID}
     * Stripe docs: append session_id via “Pass the checkout session ID” / URL template.
     * https://docs.stripe.com/payment-links/post-payment
     */
    successPath: "./?billing=success",
    cancelPath: "./?billing=cancel",
    /**
     * Stripe Customer Portal (cancel / update payment / switch plan).
     * No-code: Dashboard → Settings → Billing → Customer portal → Activate link
     * https://docs.stripe.com/customer-management/activate-no-code-customer-portal
     * Paste the shareable portal login link (or leave empty until configured).
     */
    customerPortalUrl: "",
    /**
     * Optional extra checkout hosts (in addition to defaults in billing.js).
     * Only https hosts are accepted.
     */
    allowedCheckoutHosts: null,
    /**
     * Primary rails:
     * - stripe (id only): the international card rail. The seller will be a
     *   merchant of record, not Stripe — see docs/34-PERU-OPERATOR-RUNBOOK.md.
     * - mercadopago: Peru, in soles, with automatic monthly charging. A
     *   Mercado Pago seller account is per country and this one is Peruvian:
     *   its plans charge soles and a buyer pays with a Peruvian Mercado Pago
     *   account or card, so the rest of Latin America buys on Creem, in US
     *   dollars, until there is a seller account in their country.
     */
    providers: {
      /**
       * The international rail: Creem, a merchant of record. It sells to the
       * customer in its own name, handles the tax, and pays us — which is the
       * whole reason it is here and a direct Stripe account is not. A
       * Peru-registered seller cannot be a Stripe merchant (Peru is not a
       * supported country on stripe.com/global), and a merchant of record
       * needs no company in the customer's country.
       *
       * The worker accepts a Creem webhook and /v1/claim takes `creem`, so
       * nothing here is waiting on the worker any more (VG-20 closed).
       */
      creem: {
        id: "creem",
        label: "International card",
        labelEs: "Tarjeta internacional",
        /** Regions where we recommend this rail first */
        regions: ["US", "EU", "GB", "CA", "AU", "MX", "BR", "WW"],
        /**
         * Paste the product's share link from the Creem dashboard (Products →
         * Share), or a checkout.creem.io URL. Monthly and yearly are two
         * separate Creem products: Creem has no single link that offers both.
         */
        links: {
          pro_monthly: "", // e.g. https://www.creem.io/payment/prod_xxxx
          pro_yearly: ""
        },
        /**
         * The same two products priced in euros, for the European Union
         * (VG-85, decided 2026-11-22): the links of the euro products. A
         * visitor in the EU is shown € on this rail only when both are set
         * (or, through the worker, when /v1/health says
         * `creemEurConfigured`); with one missing they are shown, and
         * charged, the dollar price instead.
         */
        linksEur: {
          pro_monthly: "", // e.g. https://www.creem.io/payment/prod_xxxx (the euro product)
          pro_yearly: ""
        },
        /**
         * Open this rail's checkouts through the worker (POST /v1/me/checkout)
         * instead of a pasted link: the worker creates the Creem checkout for
         * the signed-in account and links the purchase inside the webhook, so
         * a webhook later than the buyer cannot lose them their Pro (VG-83).
         * Needs CREEM_API_KEY, the product ids and the webhook secret on the
         * worker; /v1/health says `creemCheckoutConfigured` when it has them.
         *
         * Ships false. Setting it to true is the commit that puts Pro on sale
         * on this rail (docs/40-GO-LIVE-GATE.md step 5), exactly as pasting a
         * link used to be. The links above stay as the way to pay for a
         * browser that cannot sign in at all (VG-88), and may stay empty.
         */
        apiCheckout: false
      },
      /**
       * Kept, not used. The worker still verifies and maps Stripe webhooks, so
       * a seller who can hold a Stripe account can switch a market's `rail`
       * back to "stripe" and paste links here. No market points at it.
       */
      stripe: {
        id: "stripe",
        label: "International card",
        labelEs: "Tarjeta internacional",
        regions: [],
        /**
         * Paste Stripe Payment Link URLs (Dashboard → Payment Links → Create).
         * Use recurring prices for subscriptions.
         */
        links: {
          pro_monthly: "", // e.g. https://buy.stripe.com/xxxx
          pro_yearly: ""
        }
      },
      mercadopago: {
        id: "mercadopago",
        label: "Mercado Pago",
        labelEs: "Mercado Pago (Perú)",
        regions: ["PE"],
        /**
         * Preference init_point or payment link from Mercado Pago.
         * Peru: create plan/subscription or checkout preference in MP dashboard.
         */
        links: {
          pro_monthly: "", // e.g. https://www.mercadopago.com.pe/subscriptions/checkout?preapproval_plan_id=...
          pro_yearly: ""
        }
      }
    },
    /**
     * Plans. Prices are display-only until the checkout links are set.
     *
     * Each currency is priced on its own merits rather than converted, for two
     * reasons that are not preference: Peru's consumer code requires the price
     * shown to a Peruvian to be in soles and to be the final IGV-inclusive
     * figure, and the merchant of record that bills the rest of the world
     * cannot charge soles at all. The soles line therefore answers to the
     * Peruvian market, the dollar line to the category, and the euro line
     * (the dollar numerals, VAT included) to the European Union. The
     * reasoning and the evidence behind each number are in docs/35-PRICING.md.
     */
    plans: [
      {
        id: "free",
        name: "Free",
        nameEs: "Gratis",
        interval: null,
        priceUsd: 0,
        pricePen: 0,
        priceEur: 0,
        features: [
          "all_exercises",
          "pitch_highway",
          "local_record",
          "basic_plan",
          "value_pulse"
        ],
        cta: "current"
      },
      {
        id: "pro_monthly",
        name: "Pro Monthly",
        nameEs: "Pro mensual",
        interval: "month",
        // Set on their own merits per market, not converted from one another —
        // Peruvian law makes the sol price the operative one at home, and the
        // merchant of record cannot bill soles at all. See docs/35-PRICING.md.
        priceUsd: 7.99,
        pricePen: 19.9,
        // The European Union pays in euros, VAT included, on Creem's euro
        // products (VG-85, decided 2026-11-22; docs/35-PRICING.md). Shown
        // only where that rail can charge euros (js/billing.js euroChargeable),
        // so the price on the card is always the price charged.
        priceEur: 7.99,
        popular: true,
        // Only list features actually delivered in product (trust > feature stack theater).
        // The card shows the first five: what Pro adds that a learner asked for
        // comes first, in the order the Pro panel's "Pro suma" line names it
        // (the 28-day chart, the teacher summary, weekly goals, profiles). "No
        // ads" sits behind the fold: in the 2026-11 concept test ads were the
        // most common hesitation (33-44% of answers per concept), driven by
        // "Pro adds: no ads"; and it is only drawn at all while ads are on.
        // The guided skill sets (docs/61) are Pro once skillSetsRequirePro is
        // on, which the config says ships with the paid release; they take
        // the fifth place, and profiles go one click away.
        features: [
          "all_free",
          "pro_insights",
          "coach_pack",
          "studio_goals",
          "skill_sets",
          "multi_profile",
          "export_progress",
          "ad_free",
          "pro_progressions",
          "achievements_export",
          "extra_reminders",
          "extra_freezes"
        ],
        cta: "subscribe"
      },
      {
        id: "pro_yearly",
        name: "Pro Yearly",
        nameEs: "Pro anual",
        interval: "year",
        priceUsd: 49,
        pricePen: 119.9,
        priceEur: 49,
        badge: "saveAnnual",
        popular: false,
        hero: true,
        features: [
          "all_pro_monthly",
          "yearly_savings",
          "lesson_anchor"
        ],
        cta: "subscribe"
      }
    ],
    /**
     * Priority markets for go-to-market (research-backed vocal/singing online demand):
     * US, ES/LATAM (PE, MX, AR, CO, CL), EU (ES, DE, FR, IT, UK), BR, CA, AU, PH/IN English coaches niche
     */
    markets: [
      { code: "PE", name: "Perú", currency: "PEN", rail: "mercadopago", priority: 1 },
      { code: "US", name: "United States", currency: "USD", rail: "creem", priority: 1 },
      { code: "MX", name: "México", currency: "MXN", rail: "creem", priority: 1 },
      { code: "ES", name: "España", currency: "EUR", rail: "creem", priority: 1 },
      { code: "GB", name: "United Kingdom", currency: "GBP", rail: "creem", priority: 1 },
      { code: "DE", name: "Germany", currency: "EUR", rail: "creem", priority: 2 },
      { code: "FR", name: "France", currency: "EUR", rail: "creem", priority: 2 },
      { code: "IT", name: "Italy", currency: "EUR", rail: "creem", priority: 2 },
      { code: "BR", name: "Brasil", currency: "BRL", rail: "creem", priority: 2 },
      { code: "AR", name: "Argentina", currency: "ARS", rail: "creem", priority: 2 },
      { code: "CL", name: "Chile", currency: "CLP", rail: "creem", priority: 2 },
      { code: "CO", name: "Colombia", currency: "COP", rail: "creem", priority: 2 },
      { code: "CA", name: "Canada", currency: "CAD", rail: "creem", priority: 2 },
      { code: "AU", name: "Australia", currency: "AUD", rail: "creem", priority: 2 },
      { code: "PH", name: "Philippines", currency: "PHP", rail: "creem", priority: 3 },
      { code: "IN", name: "India", currency: "INR", rail: "creem", priority: 3 },
      // The rest of the European Union, so every member state is shown the
      // euro price (ES, DE, FR and IT are above). Non-EU Europe (GB, CH, NO,
      // IS) stays in dollars: the decision is the EU's VAT-inclusive euro.
      { code: "AT", name: "Austria", currency: "EUR", rail: "creem", priority: 3 },
      { code: "BE", name: "Belgium", currency: "EUR", rail: "creem", priority: 3 },
      { code: "BG", name: "Bulgaria", currency: "EUR", rail: "creem", priority: 3 },
      { code: "HR", name: "Croatia", currency: "EUR", rail: "creem", priority: 3 },
      { code: "CY", name: "Cyprus", currency: "EUR", rail: "creem", priority: 3 },
      { code: "CZ", name: "Czechia", currency: "EUR", rail: "creem", priority: 3 },
      { code: "DK", name: "Denmark", currency: "EUR", rail: "creem", priority: 3 },
      { code: "EE", name: "Estonia", currency: "EUR", rail: "creem", priority: 3 },
      { code: "FI", name: "Finland", currency: "EUR", rail: "creem", priority: 3 },
      { code: "GR", name: "Greece", currency: "EUR", rail: "creem", priority: 3 },
      { code: "HU", name: "Hungary", currency: "EUR", rail: "creem", priority: 3 },
      { code: "IE", name: "Ireland", currency: "EUR", rail: "creem", priority: 3 },
      { code: "LV", name: "Latvia", currency: "EUR", rail: "creem", priority: 3 },
      { code: "LT", name: "Lithuania", currency: "EUR", rail: "creem", priority: 3 },
      { code: "LU", name: "Luxembourg", currency: "EUR", rail: "creem", priority: 3 },
      { code: "MT", name: "Malta", currency: "EUR", rail: "creem", priority: 3 },
      { code: "NL", name: "Netherlands", currency: "EUR", rail: "creem", priority: 3 },
      { code: "PL", name: "Poland", currency: "EUR", rail: "creem", priority: 3 },
      { code: "PT", name: "Portugal", currency: "EUR", rail: "creem", priority: 3 },
      { code: "RO", name: "Romania", currency: "EUR", rail: "creem", priority: 3 },
      { code: "SK", name: "Slovakia", currency: "EUR", rail: "creem", priority: 3 },
      { code: "SI", name: "Slovenia", currency: "EUR", rail: "creem", priority: 3 },
      { code: "SE", name: "Sweden", currency: "EUR", rail: "creem", priority: 3 },
      { code: "WW", name: "Worldwide", currency: "USD", rail: "creem", priority: 3 }
    ]
  };

  global.VT_BILLING_CONFIG = CONFIG;

  // QA-05: once the page has its config, a console line cannot turn on the QA
  // unlock, loosen the license check or swap the object for another. Frozen
  // after the assignment, so a harness that patches the config as it is
  // assigned (tests/helpers/billing.js) still can. So can any script that runs
  // before this one, or an edited copy of the files: no static site can stop
  // that, which is why paid access rests on the server-signed license.
  const held = global.VT_BILLING_CONFIG;
  (function freeze(o) {
    Object.values(o).forEach((v) => v && typeof v === "object" && freeze(v));
    return Object.freeze(o);
  })(held);
  Object.defineProperty(global, "VT_BILLING_CONFIG", { value: held, writable: false, configurable: false, enumerable: true });
})(window);
