# Automated support tickets with MADP

Members raise tickets on the Support page; MADP's automated support (rule-based, no AI) answers most of them in
seconds from the member's own data and sends the rest to a person in the MADP console. MADP side:
`docs/SUPPORT_AUTOMATION.md` in kunalsharma-ai/MADP (MADP Panel API Contract 1.6.0).

## What this backend serves

| Who calls | Route | Code |
|---|---|---|
| MADP (admin token, like every `/api/v1/admin` route) | `GET /api/v1/admin/support/members/:id/snapshot?survey_ref=` | `app/admin/support.js` (`admin.support.status`) |
| MADP | `POST /api/v1/admin/support/actions` | `app/admin/support.js` (`admin.support.actions`) |
| The member's browser (signed-in member) | `/api/v1/helpdesk/*` | `app/routes/api/Helpdesk.js`, `app/member/helpdesk.js` |

Contract discovery (`GET /api/v1/contract`) now says 1.6.0 and lists both support capabilities.

**Snapshot**: account status, masked e-mail, points balance (the Reward ledger, as the member sees it) and the payout
threshold, the survey the member picked (status in MADP's words; a completed survey whose credit still waits for an
admin is `pending_validation`, a rejected one `quality_fail`), profile completion and owed profile points, the last 90
days of the ledger and referrals, and HCP verification for professionals. This panel has no redemption requests, so
`redemption` is always null.

**Health data stays here**: the snapshot never names a survey, a profile section or a ledger activity (they can name a
condition). The help desk refers to a survey by the member's response id, so MADP never sees its name or slug.

**Actions** (one at a time, with an idempotency key kept in `SupportAutoAction`; a repeat returns the first result):

| Action | On this panel |
|---|---|
| `CREDIT_POINTS` | Only for a survey with a completion record that is not in the ledger yet. Written exactly like the member area's own sync (same reference id, so never twice) and **Pending** until an admin approves it, like every survey credit. |
| `CREDIT_BONUS` | Profile points that are owed (the same Approved ledger rows the member area credits). |
| `SEND_RESET_LINK`, `RESEND_OTP` | The panel's own segment mailers (`lib/mail.js`): a reset link, or the verify link for a member who never verified. Adults only: a teen account goes to a person. |
| `UNSUBSCRIBE_EMAILS` | `marketingOptIn` off. |
| `RESEND_VOUCHER`, `REOPEN_REDEMPTION`, `SEND_FRESH_SURVEY_LINK`, `SEND_CHANGE_CONTACT_LINK` | Not on this panel: answers `{ ok: false, detail }` and MADP hands the ticket to a person. |

## Switching the help desk on

The member's browser never calls MADP. This backend calls MADP's Ticket API, signed with the panel's ticket key. Set in
the backend's server environment (never in the repository):

```
MADP_SUPPORT_URL=https://<MADP address>     # no path
MADP_SUPPORT_KEY=<Support settings -> Panel ticket keys in MADP, shown once>
MADP_SUPPORT_PANEL=mho                      # this panel's code in MADP
```

Without `MADP_SUPPORT_URL` and `MADP_SUPPORT_KEY` the Support page keeps the panel's own tickets (`/api/v1/support`),
exactly as before. With them, the Help & Support page (`web/src/app/member/mx/pages/HelpDesk.jsx`) shows Help Centre search, Raise a
ticket, My tickets and the conversation with "Did this solve it?".

Tests: `test/madpSupport.test.mjs` (needs MongoDB; MADP is a local fake that checks the signature).
