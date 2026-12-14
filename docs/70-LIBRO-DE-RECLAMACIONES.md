# The Libro de Reclamaciones — design, evidence and go-live

Status, 2026-12-07: **built and off.** The page, the worker routes, the admin
window and the privacy and terms text are in this branch. Nothing is filed
until the owner sets the provider's details, the sealing key and an email
provider, and redeploys the worker (section 6). Until then the page still
works as a book a consumer can use: it shows the whole Hoja to print, save or
copy, and says it could not be filed yet.

This page is not legal advice. It records what the primary sources say, what
was built against them, and which questions are for a lawyer.

## 1. What the law asks of a provider that sells online

The obligations, from the primary sources (Ley 29571, Código de Protección y
Defensa del Consumidor, arts. 24 and 150–152; DS 011-2011-PCM, Reglamento del
Libro de Reclamaciones, as amended by DS 006-2014-PCM, DS 058-2017-PCM,
DS 032-2021-PCM and DS 101-2022-PCM), and where each is kept:

| Obligation | Where it is met | Test |
|---|---|---|
| A *proveedor* with a RUC that sells through a website keeps a **virtual** book there, reachable from the home page, with no sign-in, purchase or payment (Code art. 150; Reglamento art. 4-A, Anexo III) | `libro-de-reclamaciones.html`; the home page's footer line with the book drawn beside it; a link in the Pro window where buying happens; links from the guide, privacy and terms | LRP1, `libro-config.test.mjs` (footer and Pro window), LC1 |
| The Hoja carries the Anexo I fields: correlative number and year, date, provider's name, RUC and address, consumer's identification, the bien contratado, reclamo or queja, detail, request, the provider's answer and its date, and the two legends | `hojaText` in `workers/entitlements/src/complaints.js` | LR1, LR20, `libro-config.test.mjs` (legends), LC3 |
| Only the minimum may be required: name, identity document, address **or** email, and the detail (Reglamento art. 5). Anything else missing may not stop the filing | `minimumProblems` (worker) and `problems` (page); everything else is a warning on the review step | LR4, LR4b, LRP2, LRP2b |
| On filing, the consumer gets a copy at once, by email when they gave one, and can print it, with the date and time (Reglamento art. 4-B) | The worker emails the copy and records whether it went; the page shows the Hoja to print, save as PDF, copy or download, and says truthfully whether the email went | LR11, LR12, LRP3, LRP4, LRP8 |
| Answer within **15 business days**, not extendable (Code art. 24.1 as amended; the Hoja legend) | `answerDueDate`: 15 weekdays after the Lima filing date; the admin window counts down and flags overdue Hojas | LR3, LR15, LR15b, LRP9b |
| Keep each Hoja **at least two years** (Reglamento) | Sweep deletes two years, one day and ninety days after the later of filing and answer | LR18, LR18b |
| Show INDECOPI a Hoja when it asks | Admin window: each Hoja as text, and "Export all (JSON)" | LRP9 (window), manual |
| Personal data handled under Ley 29733: purpose, minimum, security, retention, recipients and cross-border transfer stated | `privacy.html#libro` and `#libro-en`; sealed fields; no IP stored | LR8, LRP3, `privacy-merge-review.test.mjs` |

## 2. Routes compared

| Route | Why it was weighed | Why it was or was not chosen |
|---|---|---|
| **A. Our own form, filed to the worker** (built) | The readiness research (`/mnt/project-files/readiness-2026-11-21/legal/legal.md`, D3-11) names it as the route: the worker already takes private unauthenticated POSTs (problem reports), and the Hoja's number, copy, deadline and answer have to be ours to keep | Chosen. The provider holds the record it is liable for, and can prove every step: the number, the copy sent or not, the answer and its date |
| B. A `mailto:` link or a plain email address | No server work | Rejected as the only route: no correlative number, no immediate copy with a timestamp, no record the provider controls, nothing proves the answer was in time. Kept as the **fallback** when the worker cannot take a Hoja, so a consumer is never turned away |
| C. A third-party "libro virtual" service | Common for shops | Rejected for now: another processor of identity documents and addresses outside Peru, another contract, and a monthly fee, for what the worker already does. Can replace A later without changing the page's promise |
| D. INDECOPI's "Tu Libro de Reclamaciones" (24/11/2025) | Free and official | It generates the official Hoja format and notice, it does not host a provider's book (same research). Used as the reference for the Hoja's fields and legends, not as a host |

## 3. Decisions and their trade-offs

Each is a place an expert would push back; the reason it stands is given.

- **Every field the consumer types is sealed (AES-256-GCM) under a Worker
  secret, bound to the row's id.** A D1 export, a backup, a read-only token or
  a query in the dashboard shows ciphertext. Trade-off: losing the key loses
  the book, which the law says to keep. Mitigation: key rotation through
  `COMPLAINTS_KEY_PREVIOUS`, and the admin window's export for a backup kept
  outside Cloudflare. It does not protect against anyone who can deploy the
  worker (`complaints-crypto.js` says so).
- **Fail closed without the key.** The route answers 503 and stores nothing
  rather than store identity documents in the clear; `/v1/health` reports
  `complaintsEnabled: false`, and the page keeps the Hoja on screen with the
  provider's address to send it to. An answer is never emailed unless it can
  then be sealed and recorded (LR22).
- **Business days counted as weekdays, holidays not skipped.** A deadline that
  skips holidays is later than this one, never earlier, so the error is in the
  safe direction. Trade-off: on a holiday week the window asks for an answer
  a day or two sooner than the law does.
- **Dates in Lima (UTC-5, no daylight saving).** A Hoja filed at 22:00 on 31
  December belongs to that year's book (LR2).
- **Numbers are per Lima year, issued in one batch with the row**, so two
  Hojas never share a number and a failed insert gives its number back (LR6,
  LR7).
- **An answer is recorded once.** A correction goes in a new letter; the first
  answer stays as the proof. The admin window asks for a second press that
  says so (LRP9).
- **Rate limits** (6 an hour and 20 a day per address, 300 a day in all) stop
  a flood from filling the book or the email quota. Trade-off: a consumer who
  hits one is told to try later and keeps the whole Hoja on screen with the
  provider's address, so the limit never removes the right to complain. The
  address is pseudonymised by the day's key; no IP address is stored.
- **At most three emailed copies a day to one address** from the form.
  Anyone can type anyone's address, so without it the book mails a
  stranger's inbox all day under the provider's name, from many
  connections. The fourth Hoja is filed all the same, the page says the copy
  was not emailed, and the admin window shows why and can send it by hand
  (LR23). The bucket is keyed by an HMAC of the address, never the address.
- **Nothing is kept in the browser.** On a shared computer the next person
  finds nothing (LRP3 checks the storage). Trade-off: a reload loses a draft;
  the page warns before it happens.
- **The operator's notice carries no personal data**: number, kind and due
  date only (LR11).
- **The provider's identity comes from the worker's vars, never the request**,
  and the page's provider block must equal them (LR20, LC2).
- **Retention is two years, one day and ninety days** from the later of
  filing and answer: the legal minimum plus a margin for a dispute about the
  answer, then deleted, because personal data kept past its purpose is a
  breach of its own (Ley 29733 art. 8). The year counters are never deleted,
  so a number is never issued twice.

## 4. State machine

```
            (page) form ──review──▶ review ──send──▶ filed ── copy: sent | failed | not_configured | no_email | limited
                ▲                     │                │
                └──── 400 fields ─────┘                └── (admin) open ──answer(email|other, date)──▶ answered
                                      │                      │  overdue when today > due date (Lima)
                                      └── 503/404/429/offline ──▶ kept on screen (not filed), retry ──▶ review
answered or open ── 2 y + 1 d + 90 d after the later of filing and answer ──▶ deleted (counter kept)
```

Forbidden transitions, each with its test: answered → answered (LR16);
filed without a number, or two Hojas with one (LR6, LR7); "emailed" without a
send (LR11, LR12, LRP3, LRP4); an answer emailed but not recorded (LR22);
a draft shown as filed (LRP5).

## 5. Tests

- `workers/entitlements/test/complaints.test.mjs`, LR1–LR23: the worker's
  router on a real SQLite, independent oracles (calendar dates checked
  outside the code, real public RUCs, a search of every stored column for
  what was typed).
- `tests/libro.spec.js`, LRP1–LRP10: the page and the admin window against
  the worker's own `handleRequest` in process.
- `tests/node/libro-config.test.mjs`: page and worker state one provider; no
  sale while it is pending; the footer and Pro-window links; the legends.
- Mutants: 23 in the `ledger` set (LR*, judged by `complaints.test.mjs`) and
  17 in the `libro` set (LRP*, LC*), plus UL61 in `lang`. Every one killed on
  2026-12-07.

## 6. Go-live checklist (what only the owner can do)

1. **The provider's details**, in `workers/entitlements/wrangler.toml`
   (`LIBRO_PROVIDER_NAME`, `LIBRO_PROVIDER_RUC`, `LIBRO_PROVIDER_ADDRESS`) and
   the same in the provider block of `libro-de-reclamaciones.html`, with the
   complaints email address there too. `libro-config.test.mjs` fails while
   the two differ, and while anything is on sale with any of them pending.
   The address is the one SUNAT has for the RUC (the *domicilio fiscal*); for
   a natural person that is often a home, which then becomes public. A
   lawyer can say whether a different establishment address is allowed.
2. **The sealing key**: `openssl rand -base64 32`, then
   `wrangler secret put COMPLAINTS_KEY`, and **keep a copy offline**: without
   it the book cannot be read.
3. **The email provider** (go-live gate step 7): the copy by email is what
   the regulation asks for. Without it the page tells each consumer the copy
   was not emailed and to print or save it.
4. **Redeploy the worker** (schema version 10 creates the tables). The site
   goes live when this branch merges; the worker changes only when it is
   redeployed. In between, the old worker answers `POST /v1/complaints` with
   404, and the page treats that as the book being off: it says so, keeps the
   whole Hoja on screen to print, save, copy or download, offers the
   complaints address when it is filled in, and says INDECOPI can be reached
   at any time (LRP5, the 404 case, verified against main's worker). Nothing
   is shown as filed. The route check in `health-ping.yml` names
   `/v1/complaints` and the three `/v1/admin/complaints` routes as missing
   until the redeploy, which is the reminder to do it.
   `/v1/health` then reports `complaintsEnabled: true` and
   `complaintsEmailCopy: true`.
5. File one Hoja yourself, check the copy arrives, answer it from the admin
   window, and export the book once.
6. Export the book now and then (admin window, "Export all") and keep the file
   outside Cloudflare.

To rotate the key: put the old one in `COMPLAINTS_KEY_PREVIOUS`, the new one
in `COMPLAINTS_KEY`, redeploy. Old Hojas still open; new ones are sealed under
the new key.

## 7. Open questions for a lawyer

- Whether Creem, as merchant of record on the card rail, carries its own book
  for those sales; the Mercado Pago rail is the owner's either way. This book
  takes every complaint whatever the rail.
- Whether the establishment address may be other than the fiscal domicile.
- RM 244-2026-PCM is a draft that would change the Reglamento; it is not in
  force on this date. Recheck before launch.
