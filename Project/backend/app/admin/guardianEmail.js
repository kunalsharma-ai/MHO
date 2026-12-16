// The parent or guardian's e-mail on a teen registration still waiting for them (MADP Panel API Contract 1.14.0,
// admin.teens.guardian_address). For when the teen typed the address wrong: support checks the right one with the
// family and changes it from MADP, with a reason.
//
//   PUT /api/v1/admin/teens/registrations/:id/guardian-email   {email, reason, ticket_no?}
//
// :id is the teen's member id, the same id the registration pipeline lists. On this panel the request is a
// GuardianLink. A change works like the teen's own "send it to another address" (routes/api/Guardian.js /resend): the
// pending link is revoked (its code stops working) and a new pending link for the new address takes its place. Only
// while nobody answered (the latest link is still pending, expired or not); an approved or declined one is 409
// bad_state. The approval mail goes to the new address when the old one had already been sent and the brand's
// "Console e-mails to one member" switch (email_admin_actions) is on. Before the teen verified their own e-mail nothing
// is sent yet: verifying sends it, to the new address. With the switch off the address still changes; the teen's
// "Send again" in their account sends it.
import mongoose from "mongoose";
import { User, GuardianLink } from "../model/index.js";
import { AdminError } from "./http.js";
import { statusOf } from "./teens.js";
import { isOn } from "./switches.js";
import { MINOR_CATEGORY, latestLink, issueLinkCode, maskEmail } from "../lib/guardian.js";
import { sendParentApprovalMail } from "../lib/mail.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const GUARDIAN_EMAIL_STAGES = ["initial_registration", "pending_guardian_approval", "expired"];
const reference = (u) => `MHO-TN-${String(u._id).slice(-6).toUpperCase()}`;

export async function changeGuardianEmail(origin, id, body = {}, actor) {
    const why = String(body.reason || "").trim().slice(0, 500);
    if (why.length < 5) throw new AdminError("reason_required", "Give a reason of at least 5 characters");
    if (!/^[a-f0-9]{24}$/i.test(String(id || ""))) throw new AdminError("not_found", "Registration not found", 404);
    const _id = new mongoose.Types.ObjectId(String(id));
    const u = await User.findOne({ _id, origin, category: MINOR_CATEGORY, isDeleted: { $ne: true } });
    if (!u) throw new AdminError("not_found", "Registration not found", 404);
    const link = await latestLink(_id, origin);
    const status = statusOf(u, link);
    if (!link || link.status !== "pending" || !GUARDIAN_EMAIL_STAGES.includes(status))
        throw new AdminError("bad_state", `Only a registration still waiting for the guardian's first answer can get a new guardian e-mail (now ${status}). Cancel it instead.`, 409);
    const email = String(body.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 254) throw new AdminError("invalid_email", "Enter a valid e-mail address", 422);
    if (email === link.parentEmail) throw new AdminError("unchanged", "That is already the guardian's e-mail. The teen can send the link again from their account.", 409);
    if (email === String(u.mail || "").toLowerCase()) throw new AdminError("guardian_own_email", "The guardian needs their own e-mail address, not the teen's", 422);
    if (await User.exists({ mail: email, origin, category: MINOR_CATEGORY })) throw new AdminError("guardian_is_teen", "That e-mail belongs to a teen account of this panel", 422);

    const before = maskEmail(link.parentEmail);
    const wasSent = Boolean(link.sentAt);
    const ticket = String(body.ticket_no || "").trim().slice(0, 40);
    const now = new Date();
    // the old link's code stops working, as when the teen sends it to another address
    await GuardianLink.collection.updateOne({ _id: link._id }, {
        $set: { status: "revoked", tokenHash: null, decidedAt: now, updatedAt: now,
            revokedBy: { by: `madp:${actor || "admin"}`, reason: why, ...(ticket ? { ticketNo: ticket } : {}), newAddress: maskEmail(email) } },
    });
    const fresh = await GuardianLink.create({ minor: _id, parentEmail: email, origin, status: "pending", requestedAt: new Date(now.getTime() + 1) });

    let linkSent = false;
    let linkReason = null;
    if (!wasSent) linkReason = "teen_not_verified";
    else if (!(await isOn(origin, "email_admin_actions"))) linkReason = "email_off";
    else {
        linkSent = await sendParentApprovalMail(u, fresh, await issueLinkCode(fresh));
        if (!linkSent) linkReason = "send_failed";
    }
    const latest = await latestLink(_id, origin);
    return {
        id: String(id),
        reference: reference(u),
        status: statusOf(u, latest),
        before: { email: before },
        after: { email: maskEmail(email) },
        linkSent,
        linkReason,
    };
}
