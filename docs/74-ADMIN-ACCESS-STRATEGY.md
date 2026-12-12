# 74. Admin access for testers, friends and family

Written 12 December 2026 for the beta's fourth step: inviting testers, friends and family. The admin page
(`admin.html`, `js/admin.js`) and the worker's admin routes (`workers/entitlements/src/api.js`,
`admin-api.js`, `admin-safety.js`) already gave and took back Pro. This round copies the safeguards PyArcana's
admin has and this one lacked, and writes down who gets access, how it is taken back, what is logged and what
happens to licences already handed out.

## 1. Who gets in, and how

| Person | How they get access | Where it is decided |
| --- | --- | --- |
| Admin (Pablo) | An address in the worker secret `ADMIN_EMAILS`, signed in **with Google less than 12 hours ago**. An emailed-code session, or a Google one older than 12 hours, gets `401 reauth_required` and the page shows the Google button again without signing out. | `isAdmin` (accounts.js) and `adminGate` (admin-safety.js) |
| Tester | A `comp` grant from the admin page ("Tester", up to 3650 days). No role table: a tester is an account with a running comp grant, listed under "Quién tiene Pro" filtered by kind. | `handleAdminCreateGrant` |
| Friend or family member | A `gift` grant by address from the admin page, or a gift code (`VOCAL-…`) shared in a group chat with a set number of uses. | `handleAdminCreateGrant`, gift codes |
| Anyone who signs in with Google | The free trial the worker is configured for (30 days on the live worker today). | `trialDays` in the worker config |

A gift or tester grant to someone who has **never signed in** starts at their first sign-in and keeps its length,
as PyArcana's invitations do. Before that, the admin page says "tendrá N días de Pro a partir de su primera entrada"
and the lookup shows "Aún no ha entrado nunca". N is the longest waiting grant, because every waiting grant restarts
at the first sign-in; end dates are no guide until then. A gift to someone who has signed in starts now. Gift codes
and trials are never deferred, since the person is signed in when they get them.

The "Acceso interno" form (`qa/generate-test-accounts.mjs`, `tester.ffNN` accounts) stays a QA tool. Its passwords
are random 20-character strings stored as salted hashes, it is hidden on deploys with accounts unless the address has
`?staff`, and it grants nothing while `demoUnlockEnabled` is false. Friends and family get Google plus a grant, never
those accounts.

## 2. Taking access back

- **Revoke a grant**: "Quitar acceso" asks for confirmation, then a reason (3 to 300 characters). The worker
  refuses a revoke without one (`reason_required`).
- **Switch an account off**: "Desactivar cuenta" needs a reason, stamps `disabled_at` and ends every session of the
  account in the same batch. A switched-off account cannot sign in, by Google or by code. An admin cannot switch off
  their own account (`cannot_disable_self`).
- **Switch it back on**: "Reactivar cuenta" needs a reason. Old sessions stay ended, so the person signs in again.
- Switching off does **not** revoke grants. A grant revoked separately stays revoked when the account comes back.

## 3. What is logged

Every admin request writes one row to `admin_audit` before it runs, in the same statement that decides whether it
may run (`adminGate`): actor, `METHOD /path` without the query string, and `allowed` or `reauth_required`. If that row
cannot be written the request is refused (fail-closed). A member who tries an admin route is logged as `forbidden`.

Each write then adds an outcome row: `grant.create`, `grant.revoke`, `account.disable`, `account.enable`,
`gift_code.create` and `gift_code.revoke`, with the
target account, the grant id in `ref`, the request id for gifts, and the reason with any email address replaced by
`[email]`. Outcome rows are fail-open: a failure to write one does not undo the change, which is already made.

Rows are kept 400 days and swept with the rest. The account view lists the last 20 entries for that person, newest
first; `GET /v1/admin/audit` lists them all, narrowed by person if asked, for admins only.

Admin requests are limited to 120 an hour per account, members' refusals included. The 121st gets `429` and is not
logged, so the log cannot be flooded through the limit.

## 4. One gift per press

Each press of "Dar Pro" sends a fresh `requestId`. If the answer is lost, the page asks once more with the same key
and the worker answers with the gift it already saved ("Ese regalo ya estaba guardado; no se creó otro"). The key is
unique per admin in `admin_audit (actor_id, request_id)`, so two racing requests cannot both make a grant.

## 5. Licences already handed out

- A licence the site holds is a signed token valid for up to 72 hours (`LICENSE_TTL_SECONDS`). Revoking a grant or
  switching an account off takes effect at the next refresh, so a device that stays offline keeps Pro for up to three
  days. The revoke confirmation says so.
- Paid licences claimed by licence id (`/v1/license`, the purchases from before accounts) are not tied to the account
  switch. Taking one back is a refund or a reversal in the payment provider, which the ledger follows.
- Rotating the licence signing key is separate from this work: tokens signed with the old key stop verifying when the
  site carries the new public key, and each device fetches a new one from `/v1/me` on its next visit.

## 6. Deploy order

1. **Site first.** The new `admin.js` works against the old worker: the lookup falls back to `GET` on `405`, the
   switch and the log are drawn only when the worker sends them, and the extra fields are ignored.
2. **Worker second** (`node workers/entitlements/scripts/deploy-main.mjs`; the runbook in PR "claude/runbook" adds the paste-ready commands). `ensureSchema` creates
   `session_methods` and `admin_audit` (schema 12, new tables only). After this, every admin signs in with Google
   once, because sessions opened before the deploy have no recorded method.
3. Check `ADMIN_EMAILS` on the `vocalstudio-pe` worker holds the address Pablo signs in with
   (`wrangler secret list` shows that it is set, not its value).

The old `admin.js` against the new worker would fail the lookup (`GET` answers 405) and every revoke
(`reason_required`), which is why the order matters.

## 7. Trade-offs taken

- Deferred gifts overlap paid time and the trial instead of queueing after them.
- A 12-hour Google window means signing in again each working day, and the studio's own gift-code form gets
  `reauth_required` for an admin whose session is older.
- Two log rows per write (the gate's and the outcome's), so the 400-day log grows by about twice the writes.
- The reason dialog is the browser's own prompt, which is plain but works with a screen reader and on a phone.
- Gift codes are written into the log's target column, so anyone who can read the log can read the codes; only admins
  can.
- One pull request for the worker and the page together, over the two-PR limit, because the page needs the worker's
  answers and its tests run against the real worker code.
