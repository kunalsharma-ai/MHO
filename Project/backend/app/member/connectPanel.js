// What SampConnect (connect.js) needs from this panel: its name, whether a teen's guardian agreed to the panel at all, who
// that guardian is, and its mail service.
import { sendMail as send } from "../../utils/index.js";
import { User } from "../model/index.js";
import { approvedLink } from "../lib/guardian.js";
// signUp: where a parent without an account creates one. page: where a click on a notification opens SampConnect. alertsName: null, because an alert about a new survey never names
// the health panel: somebody may look over the member's shoulder
export const BRAND = { name: "MyHealthOpinions", color: "#a3134c", light: "#f9a8d4", privacy: "/privacy", logo: () => process.env.MAIL_LOGO_MHO || "https://mailer.frequentresearch.com/mailer/v7/brand/mho-mark.png", page: "/member/connect?o=", signUp: "/sign-up", alertsName: null };
export { guardianAgreed } from "./socialRewardsPanel.js";

/** The parent who approved a signed-in teen: { email, name }, or null. */
export async function parentOf(req) {
    const link = await approvedLink(req.user._id, req.origin);
    const u = link && (await User.findOne({ _id: link.parent, isDeleted: { $ne: true } }).select("mail name").lean());
    return u?.mail ? { email: u.mail, name: u.name?.first || "" } : null;
}

/** The member account with this e-mail address, or null. */
export const accountOf = (origin, email) => User.findOne({ origin, mail: String(email || "").trim().toLowerCase(), isDeleted: { $ne: true } }).lean();

/** True only when the mail service took it; its client answers with a status instead of throwing. */
export async function sendMail(req, to, subject, html) {
    try {
        const r = await send({ origin: req.origin, "content-type": "application/json" }, to, subject, html);
        return r?.status >= 200 && r.status < 300 && r.data?.status !== "error" && !r.data?.error;
    } catch (e) {
        console.error("connect mail not sent:", e.message);
        return false;
    }
}
