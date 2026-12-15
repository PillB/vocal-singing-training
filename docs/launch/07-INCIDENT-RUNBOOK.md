# Incident runbook: personal data

**Written 14 December 2026.** What to do, and by when, if personal data held
by the account worker or one of its processors is exposed, changed or lost.
Peru's rules are DS 016-2024-JUS arts. 34 to 36, in force since
31 March 2025. Counsel's question 11 ([05](05-COUNSEL-BRIEF.md)) asks which
incidents count at this size and whether this procedure is right. Until counsel
answers, this runbook takes the cautious reading.

`tests/node/incident-runbook.test.mjs` holds three parts of this page to their
sources. The clocks must match the articles. Every secret `wrangler.toml` tells
the operator to set must have a row under "Rotating a secret". Every recipient
in the records of processing ([06](06-RECORDS-OF-PROCESSING.md)) must have a
row under "Processors", and so must anyone this page names there.

## The clocks

Every clock starts when you learn of the incident or have evidence of it
("tome conocimiento o constancia", art. 34.1). That is not when it began.
Write that moment down first, in Lima time and in UTC.

| Clock | Deadline | Starts | Rule |
|---|---|---|---|
| Record the incident | at once, every incident, notified or not | when you learn of it | DS 016-2024-JUS art. 35 |
| A processor tells us | at once ("de forma inmediata") | when the processor learns of it | DS 016-2024-JUS art. 36 |
| Tell the ANPD | 48 hours | when you learn of it or have evidence ("tome conocimiento o constancia") | DS 016-2024-JUS art. 34.1 |
| Tell the people affected | 48 hours, without undue delay | when you learn of it or have evidence ("tome conocimiento o constancia") | DS 016-2024-JUS art. 34.3 |

**When the ANPD must be told (art. 34.1).** When the incident exposes a large
volume of data, may reach many people, involves sensitive data, or clearly
harms the people's other rights. Telling the ANPD is still required when you
think the incident is already resolved. A notice sent after 48 hours must say
why it is late.

**When the people must be told (art. 34.3 and 34.4).** When the incident
affects their other rights. You do not have to tell them when it had none of
those effects and the measures taken fully resolved it.

**The cautious reading used here.** Tell both the ANPD and the people whenever
account emails, live sessions or saved progress leave our control. The law does
not say how many people is "many". A notice that turns out unnecessary costs
an afternoon. A missed or late one is an infraction, and it must explain
itself. Art. 34.5 also names the Centro Nacional de Seguridad Digital; whether
it applies at this size is part of counsel's question 11.

If counsel finds that the GDPR applies to visitors from the EU, an EU clock is
added: 72 hours to the supervisory authority (GDPR art. 33).

**What the notice must say (art. 34.2).**

1. The nature of the incident: the kinds of data, and roughly how many people.
   Take the kinds from the records of processing, table by table.
2. Who to contact: name and contact details.
3. Its likely consequences.
4. The measures taken or proposed, to fix it and to soften its effects.

**Where to send it.** In October 2025 the PCM and the ANPD launched a single
form for security incidents, the Formulario Virtual Único de Registro de
Incidentes de Seguridad de la Información. In March 2026 El Peruano reported
that the platform meant to centralise notices was not active. Use the form if
it is live. Otherwise send the notice to the Ministerio de Justicia's virtual
filing desk (mesa de partes virtual), addressed to the ANPD, and keep the
receipt. Counsel's question 11 asks which channel is right.

## First hour: stop it and write it down

1. **Open the record.** Use the template at the end of this page. Keep it in a
   private place, never in this repository: the repository is public, and the
   record will name people.
2. **Stop the leak.**
   - A secret was exposed: it was committed, pasted into a log or chat, or
     sits on a lost laptop. Rotate it, as in the table below.
   - A code fault exposes data: roll the worker back to the previous version,
     using the deployment receipt ([docs/53](../53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md)).
     Then fix it forward with a test that fails on the fault.
   - Someone may hold live sessions: run
     `DELETE FROM sessions` with `wrangler d1 execute vocal-studio-accounts --remote`.
     Everyone is signed out and signs in again by code. The table keeps only
     SHA-256 hashes of the tokens, so a copy of the database alone does not
     give live sessions.
   - A processor tells us: follow its instructions, then check what it holds
     for us (see "Processors").
3. **Keep the evidence.** Before changing data, note the D1 Time Travel
   bookmark for this moment (docs/53). Save the worker logs (Cloudflare
   observability is on) and any message from the processor.

## Rotating a secret

Set each new value with `wrangler secret put <NAME>`. Rotate first, then
investigate. A leaked value works for whoever holds it until it changes.

| Secret | What it protects | How to rotate, and what it costs |
|---|---|---|
| `LICENSE_PRIVATE_KEY_PKCS8_B64` | signs the Pro licence tokens; whoever holds it can mint Pro | Set `LICENSE_ID_KEY` first if it is unset, so licence ids stay stable. Make a new key with `workers/entitlements/scripts/generate-keys.mjs` and bump `LICENSE_KEY_ID` in `wrangler.toml`. Tokens signed with the old key last at most `LICENSE_TTL_SECONDS` (72 hours). |
| `LICENSE_ID_KEY` | derives new licence ids | Changing it changes the id the next webhook derives for a new customer. Rotate only with the signing key, and only if it leaked. |
| `STRIPE_WEBHOOK_SECRET` | proves a Stripe webhook is Stripe's | Roll the secret in the provider's dashboard, then set it here. The provider retries a webhook refused in between, and the daily reconciliation (docs/68) catches any it gives up on. |
| `MP_WEBHOOK_SECRET` | proves a Mercado Pago webhook is Mercado Pago's | As above, in Mercado Pago. |
| `CREEM_WEBHOOK_SECRET` | proves a Creem webhook is Creem's | As above, in Creem (Developers > Webhook). |
| `MP_ACCESS_TOKEN` | reads payments from Mercado Pago | Revoke it and make a new one in Mercado Pago. Reconciliation pauses until the new one is set. |
| `CREEM_API_KEY` | creates checkouts and opens the billing portal | Revoke it and make a new one in Creem. Checkout fails until the new one is set. |
| `RESEND_API_KEY` | sends the sign-in code email | Revoke and replace at once: a leaked key can send email as the site. Sign-in by code fails until the new one is set. |
| `BREVO_API_KEY` | as above, when Brevo sends | As above, in Brevo. |
| `MAILERSEND_API_KEY` | as above, when MailerSend sends | As above, in MailerSend. |
| `ADMIN_EMAILS` | who may use the admin routes | Not a key. If an admin's mailbox is compromised, remove that address and sign them out (`DELETE FROM sessions WHERE account_id = …`). |
| `COMPLAINTS_KEY` | seals each Hoja de Reclamación | Set the old value as `COMPLAINTS_KEY_PREVIOUS`, then a new `COMPLAINTS_KEY` (`openssl rand -base64 32`). Never drop the old value until no Hoja needs it: losing it loses every Hoja sealed under it. |
| `COMPLAINTS_KEY_PREVIOUS` | opens Hojas sealed before the last rotation | Set only during a rotation, as above. |
| `EVENTS_IP_KEY` | the per-address buckets of the events route | Rotate freely. Only today's rate-limit buckets reset. |

Outside the worker: the Cloudflare API token and the Cloudflare and GitHub
logins. Revoke the token in the Cloudflare dashboard, make a new one with the
same permissions, and check the account's audit log for changes made with it.

## Hours 1 to 48: work out who, decide, tell

1. **Which tables, which people.** The records of processing say what each
   table holds. Count the people from the tables involved, for example
   `SELECT COUNT(*) FROM accounts` or
   `SELECT COUNT(DISTINCT account_id) FROM progress`. If the anonymous tables
   (`events`, `exposures`, `voice_labels`) are involved, say how many browsers.
   They are keyed by a random browser id, not by a person.
2. **Decide.** Use the art. 34.1 and 34.3 tests above. Write the decision and
   the reason in the record, whichever way it goes (art. 35).
3. **Tell the ANPD** with the four points of art. 34.2, before the 48 hours
   run out. If not everything is known yet, send what is known. Say what is
   still being worked out, and send the rest when you have it.
4. **Tell the people affected** by email from the configured sender. Say what
   happened, which of their data, what has been done, what they should do
   (for example, ignore sign-in codes they did not ask for), and who to write
   to. Write it in Spanish, with English for accounts that use English.
5. **Payment providers.** If a webhook secret or API key leaked, tell Creem or
   Mercado Pago, and rotate it.

## After: so it does not happen again

- Find the root cause. Add a test that fails on it, as the repository requires
  for every fault, and record it in the release ledger (docs/54).
  Leave names, emails and phone numbers out of the ledger.
- Close the record with the date, what was done, and what was sent to whom.

## Processors

Who holds data for us, as the records of processing list them. Each must tell
us at once when it learns of an incident (art. 36). They write to the email on
the account we hold with them.

| Processor | What it holds for us | What to do if it reports an incident |
|---|---|---|
| Cloudflare | the worker, the D1 database (every table in 06) and KV | Ask which resources and dates. Treat it as exposure of every table in 06 until it says otherwise. |
| GitHub Pages | serves the site; sees visitors' IP addresses | Ask whether request logs were exposed. Nothing of the account database is there. |
| Resend | the sign-in code emails, when it is the sender | Ask which messages and dates. The codes expire after 15 minutes, but the addresses are exposed. |
| Brevo | as above, when it is the sender | As above. |
| MailerSend | as above, when it is the sender | As above. |
| Google | who signed in with Google | Follow Google's notice. We hold only the Google subject id and the email. |
| Mercado Pago | payments, on its own pages | It is the controller of its own payment data. Ask whether our webhook or token was involved. |
| Creem (Armitage Labs OÜ) | the subscription it sells in its own name | As above: it is the merchant of record. Ask whether our webhook or API key was involved. |

## Record template

Copy into a private document, one per incident.

- Learned at (Lima / UTC), and how:
- What happened, as known now:
- Tables and kinds of data (from 06):
- People or browsers affected, roughly:
- Contained at, and how:
- Secrets rotated, and when:
- Art. 34.1 decision (tell the ANPD?), and why:
- Art. 34.3 decision (tell the people?), and why:
- ANPD notice sent at, through which channel, and the receipt:
- People told at, and how many:
- Root cause, the test that now fails on it, and the ledger entry:
- Closed at:
