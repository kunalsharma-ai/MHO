# Automated support tickets with MADP

Members raise tickets on the Support page; MADP's automated support (rule-based, no AI) answers most of them in
seconds from the member's own data and sends the rest to a person in the MADP console. MADP side:
`docs/SUPPORT_AUTOMATION.md` in kunalsharma-ai/MADP (MADP Panel API Contract 1.6.0, and 1.8.0 for the link).

## What this backend serves

| Who calls | Route | Code |
|---|---|---|
| MADP (admin token, like every `/api/v1/admin` route) | `GET /api/v1/admin/support/members/:id/snapshot?survey_ref=` | `app/admin/support.js` (`admin.support.status`) |
| MADP | `POST /api/v1/admin/support/actions` | `app/admin/support.js` (`admin.support.actions`) |
| The member's browser (signed-in member) | `/api/v1/helpdesk/*` | `app/routes/api/Helpdesk.js`, `app/member/helpdesk.js` |

Contract discovery (`GET /api/v1/contract`) now says 1.8.0 and lists the three support capabilities.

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

Nothing to set on this server. MADP links the help desk itself, over the same panel token it already uses for every
other admin route (Panel API Contract 1.8.0, `admin.support.link`):

| Who calls | Route | Code |
|---|---|---|
| MADP (admin token) | `GET /api/v1/admin/support/link` | `app/admin/supportLink.js`: `{linked, source: "madp"\|"env"\|null, madp_url, panel_code, key_last4, linked_at}`, never the key |
| MADP (admin token) | `PUT /api/v1/admin/support/link` with `{madp_url, panel_code, key}` | Stores MADP's address, this brand's code in MADP and the key the help desk signs with (`SupportLink`, one per brand) |

MADP checks the link every few minutes and sends it again when anything differs (a new key, a new address), so the
only step at deploy is: deploy this image, then press **Check contract** on MADP's Panel connections. Within a few
minutes the Contact Support tab shows Help Centre search, Raise a ticket, My tickets and the conversation with "Did
this solve it?". `madp_url` must be https (http only to a local or internal name such as `http://madp-api:4000`).

The member's browser never calls MADP: this backend calls MADP's Ticket API, signed with that key.

**Older set-ups** that put these in the server's environment keep working until MADP links the brand (the link then
wins, and the variables can be removed):

```
MADP_SUPPORT_URL=https://<MADP address>     # no path
MADP_SUPPORT_KEY=<the panel's ticket key from MADP>
MADP_SUPPORT_PANEL=mho                      # this panel's code in MADP
```

With neither a link nor these, the Support page keeps the panel's own tickets (`/api/v1/support`), exactly as before.

Tests: `test/madpSupport.test.mjs` (needs MongoDB; MADP is a local fake that checks the signature); it includes the link over the token.
