// The website's Live help chat and Contact form (#100). Both used to post to addresses the API did not have
// (/api/enquiry and /api/v1/contact), so a visitor's question never reached anyone.
//
//   POST /api/v1/enquiry   { name, email, phone?, country?, topic?, message, source?, page? }   (Live help chat)
//   POST /api/v1/contact   same body                                                           (Contact page)
//
// Each question becomes a support ticket (the same tickets the team answers in the admin console) and is emailed to
// the support team through the existing mail process (email-template + email services, mailer/support/*.liquid):
// every admin, root and agent account of this site, plus the addresses in MHO_SUPPORT_TEAM_EMAIL (comma separated).
// The visitor gets the usual "ticket created" mail. Answers { status, message, data: [] }.
import express from "express";
import { SupportTicket, User } from "../../model/index.js";
import { limits } from "../../lib/limits.js";
import { sendSupportMail } from "../../lib/mail.js";

const router = express.Router();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const clip = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const reply = (res, code, status, message) => res.status(code).json({ status, message, data: [] });

/** Who the team is on this site: admin, root and agent accounts, plus MHO_SUPPORT_TEAM_EMAIL. */
export async function teamAddresses(origin) {
    const staff = await User.find({ origin, role: { $in: ["admin", "root", "agent"] }, isDeleted: { $ne: true } }).select("mail").lean().catch(() => []);
    const extra = String(process.env.MHO_SUPPORT_TEAM_EMAIL || "").split(",");
    return [...new Set([...staff.map((u) => u.mail), ...extra].map((m) => String(m || "").trim().toLowerCase()).filter((m) => EMAIL.test(m)))];
}

const handler = (kind) => async (req, res) => {
    try {
        const b = req.body || {};
        const v = {
            name: clip(b.name, 80),
            email: clip(b.email, 120).toLowerCase(),
            phone: clip(b.phone, 30),
            country: clip(b.country, 60),
            topic: clip(b.topic, 120) || (kind === "live-chat" ? "Live chat question" : "Website enquiry"),
            message: clip(b.message, 2000),
            page: clip(b.page, 200),
        };
        if (!v.name) return reply(res, 422, "error", "Please enter your name.");
        if (!EMAIL.test(v.email)) return reply(res, 422, "error", "Please enter a valid email address.");
        if (!v.message) return reply(res, 422, "error", "Please type your question.");
        const source = kind === "live-chat" ? "live-chat" : clip(b.source, 30).toLowerCase() || "contact";
        const description = [
            `<p>${esc(v.message).replace(/\n/g, "<br>")}</p>`,
            `<p><small>From the website ${kind === "live-chat" ? "Live help chat" : "Contact form"}${v.page ? ` on ${esc(v.page)}` : ""}.`,
            `${v.phone ? ` Phone: ${esc(v.phone)}.` : ""}${v.country ? ` Country: ${esc(v.country)}.` : ""}</small></p>`,
        ].join("");
        // the question must reach the team even when the site cannot number tickets (no "support-ticket" idconfig row)
        const ticket = await SupportTicket.create({
            origin: req.origin,
            subject: v.topic,
            description,
            category: source,
            department: "support",
            tags: [source],
            issueRaisedBy: { name: v.name, email: v.email },
            created: { From: req.clientIP },
        }).catch((error) => {
            console.error(`[enquiry] the ticket could not be saved (${error.message}); mailing the team anyway`);
            return { ticketNo: "" };
        });
        const data = {
            user: { name: v.name, email: v.email },
            data: { ticketNo: ticket.ticketNo, subject: v.topic },
            enquiry: { ...v, source, ticketNo: ticket.ticketNo, site: req.origin },
        };
        const team = await teamAddresses(req.origin);
        const reached = await sendSupportMail("enquiry-team", team, `New ${kind === "live-chat" ? "Live help" : "website"} question${ticket.ticketNo ? ` ${ticket.ticketNo}` : ""}: ${v.topic}`, data, req.origin);
        if (!team.length || !reached.length) console.error(`[enquiry] ticket ${ticket.ticketNo}: no support team address was reached (team: ${team.length})`);
        await sendSupportMail("ticket-created-user", v.email, "My Health Opinions: Support Ticket Created", data, req.origin);
        return reply(res, 200, "success", "Thank you. Our team will reply by email, usually the same working day.");
    } catch (error) {
        console.error("enquiry:", error.message);
        return reply(res, 500, "error", "Your message could not be sent right now. Please try again.");
    }
};

router.post("/enquiry", limits.enquiry, handler("live-chat"));
router.post("/contact", limits.enquiry, handler("contact"));

export default router;
