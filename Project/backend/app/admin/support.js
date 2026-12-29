// Automated support tickets (MADP Panel API Contract 1.6.0): the member snapshot MADP's rule engine reads
// (admin.support.status) and the approved fixes it may ask for (admin.support.actions). MADP decides with fixed rules,
// checks its own limits and keeps the audit trail; this panel only reads its own records and carries out one action at
// a time, with an idempotency key so a retry never acts twice. Contact details leave masked.
//
// Health data stays here: the snapshot never names a survey, a profile section or a ledger activity (they can name a
// condition). A survey is referred to by the member's response id, which says nothing about its topic.
//
// Points are the Reward ledger (lib/points.js): survey credits start Pending until an admin approves them, profile
// and referral credits are Approved, payouts are negative rows. A support credit is written exactly as the member
// area's own sync would write it (same reference id, so it can never be paid twice), and a survey credit stays
// Pending for the admin's approval like every other survey credit. This panel has no redemption requests, vouchers,
// fresh survey links or contact-change links: those actions answer { ok: false } and MADP hands the ticket to a person.
import mongoose from "mongoose";
import { User, Response, Survey, Reward, ExpertVerification, SupportAutoAction } from "../model/index.js";
import { memberType } from "./members.js";
import { maskEmail } from "./mask.js";
import { AdminError } from "./http.js";
import { readPoints, refId, thresholdFor, REFERRAL_POINTS } from "../lib/points.js";
import { profileStatus } from "../lib/profileStatus.js";
import { issueToken } from "../lib/tokens.js";
import { sendSegmentMail } from "../lib/mail.js";

export const ACTION_CODES = ["RESEND_VOUCHER", "REOPEN_REDEMPTION", "CREDIT_POINTS", "CREDIT_BONUS", "SEND_RESET_LINK", "SEND_CHANGE_CONTACT_LINK", "RESEND_OTP", "SEND_FRESH_SURVEY_LINK", "UNSUBSCRIBE_EMAILS"];
const DAY = 86_400_000;
const PROFESSIONAL = ["hcp", "healthcare professional", "doctor", "physician"];
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const live = { isDeleted: { $ne: true } };
const iso = (d) => (d ? new Date(d).toISOString() : null);
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const isDuplicate = (e) => e && (e.code === 11000 || /E11000|duplicate key|already credited/i.test(String(e.message || "")));

/** This panel's response statuses in the words of MADP's rules (complete, screened_out, over_quota, incomplete...). */
export function surveyStatus(s) {
    const v = String(s || "").toLowerCase();
    if (v === "complete" || v === "completed") return "complete";
    if (v === "terminate" || v === "terminated") return "screened_out";
    if (v === "overquota" || v === "over_quota") return "over_quota";
    if (v === "quality" || v === "quality_fail" || v === "rejected") return "quality_fail";
    if (v === "invited") return "invited";
    return "incomplete";
}

const accountStatus = (u) => (u.archivedAt ? "closed" : String(u.memberStatus || u.accountStatus || "active").toLowerCase());
const KIND = { Response: "survey", Profile: "profile", Referral: "referral", Adjustment: "adjustment", Support: "support" };

async function loadMember(origin, id) {
    if (!isId(id)) throw new AdminError("not_found", "Member not found", 404);
    const u = await User.collection.findOne({ _id: oid(id), origin, ...live });
    if (!u) throw new AdminError("not_found", "Member not found", 404);
    return u;
}

async function profileState(u) {
    const st = await profileStatus(u).catch(() => ({ sections: [], overall: 0 }));
    const sections = st.sections || [];
    const complete = sections.filter((s) => s.status === "complete" && !s.notApplicable && Number(s.points) > 0);
    const refs = complete.map((s) => ({ s, id: refId("Profile", `${u._id}:${String(s.slug ?? "").trim().toLowerCase()}`) }));
    const have = new Set((await Reward.collection.find({ user: u._id, "reference.id": { $in: refs.map((r) => r.id) } }).toArray()).map((r) => String(r.reference.id)));
    const owed = refs.filter((r) => !have.has(String(r.id)));
    const anyCredited = await Reward.collection.countDocuments({ user: u._id, origin: u.origin, "reference.source": "Profile", status: { $ne: "Rejected" } });
    return {
        owed,
        view: {
            completion_pct: Number(st.overall) || 0,
            // how many sections are open, never their names (a section can name a condition)
            pending_sections: sections.filter((s) => s.status !== "complete").map((s, i) => `Section ${i + 1}`).slice(0, 40),
            bonus_eligible: owed.length > 0,
            bonus_credited: anyCredited > 0,
            bonus_points: owed.reduce((a, r) => a + Number(r.s.points), 0) || null,
        },
    };
}

/** The member's response for a survey ref (the response id the help desk's picker sends). */
async function responseFor(u, origin, ref) {
    const r = String(ref || "").trim();
    if (!isId(r)) return null;
    return Response.collection.findOne({ _id: oid(r), user: u._id, origin, ...live });
}

async function surveyView(u, origin, ref) {
    const response = await responseFor(u, origin, ref);
    if (!response) return null;
    const [survey, credit] = await Promise.all([
        response.survey?.slug ? Survey.collection.findOne({ origin, slug: response.survey.slug, ...live }) : null,
        Reward.collection.findOne({ user: u._id, "reference.id": response._id }),
    ]);
    let status = surveyStatus(response.status);
    // A completed survey's credit waits for an admin (Pending) and may be rejected.
    if (status === "complete" && credit?.status === "Pending") status = "pending_validation";
    if (status === "complete" && credit?.status === "Rejected") status = "quality_fail";
    const st = String(survey?.status || "").toLowerCase();
    const open = survey ? ["active", "live"].includes(st) && !(survey.active?.to && new Date(survey.active.to).getTime() < Date.now()) : false;
    return {
        survey_ref: String(response._id),
        status,
        open,
        completed_at: surveyStatus(response.status) === "complete" ? iso(response.timeline?.end || response.updatedAt) : null,
        points_expected: Number(response.points) || Number(survey?.points) || 0,
        points_credited: credit && credit.status === "Approved" ? Number(credit.reward) || 0 : 0,
        // survey credits wait for an admin's approval; there is no fixed number of days
        validation_days: null,
        consolation_points: 0,
        fresh_link_count: null,
    };
}

async function referralView(u, origin) {
    const friends = await User.collection.find({ origin, referredBy: String(u._id), ...live }).sort({ createdAt: -1 }).limit(1).toArray();
    if (!friends.length) return null;
    const f = friends[0];
    const paid = await Reward.collection.findOne({ user: u._id, "reference.id": refId("Referral", `${u._id}:${f._id}`) });
    // this panel pays a referral once the friend has verified their e-mail
    return { status: f.isVerified?.email === "verified" ? "verified" : "joined", referee_completed: f.isVerified?.email === "verified", bonus_credited: Boolean(paid && paid.status !== "Rejected"), bonus_points: REFERRAL_POINTS };
}

/** GET /support/members/:id/snapshot?survey_ref=&redemption_ref= */
export async function snapshot(origin, id, q = {}) {
    const u = await loadMember(origin, id);
    const [points, survey, profile, referral, expert, invites] = await Promise.all([
        readPoints(u).catch(() => ({ totalPoints: 0, history: [] })),
        surveyView(u, origin, q.survey_ref),
        profileState(u),
        referralView(u, origin),
        ExpertVerification.collection.findOne({ user: u._id, origin }),
        Response.collection.countDocuments({ user: u._id, origin, createdAt: { $gte: new Date(Date.now() - 30 * DAY) }, ...live }),
    ]);
    const since = Date.now() - 90 * DAY;
    const status = accountStatus(u);
    const isHcp = PROFESSIONAL.includes(String(u.category || "").toLowerCase());
    return {
        member_id: String(u._id),
        first_name: clip(u.name?.first, 80),
        country: clip(u.address?.[0]?.country ? String(u.address[0].country).toUpperCase() : null, 8),
        language: "en",
        account_status: status,
        fraud_flag: ["blocked", "fraud", "banned"].includes(status) || u.fraudFlag === true,
        email_verified: u.isVerified?.email === "verified",
        email_masked: u.mail ? maskEmail(u.mail) : null,
        is_hcp: isHcp,
        points_balance: Number(points.totalPoints) || 0,
        redeem_threshold: thresholdFor(u.category),
        currency: "USD",
        last_otp_at: null,
        invitations_30d: invites,
        profile: profile.view,
        survey,
        redemption: null,
        // the kind of each movement only, never its activity text (it can name a survey topic)
        ledger_90d: (points.history || [])
            .filter((e) => e.status !== "Rejected" && e.createdAt && new Date(e.createdAt).getTime() >= since)
            .slice(0, 100)
            .map((e) => ({ date: iso(e.createdAt), points: Number(e.points) || 0, reason_code: e.points < 0 ? "payout" : KIND[e.source] || "other", reason: e.status === "Pending" ? "Pending approval" : null })),
        referral,
        hcp: isHcp ? { verification_status: expert ? (expert.status === "requested" ? "pending" : expert.status === "declined" ? "rejected" : expert.status) : null, expected_by: null, reject_reason: null, payment_days: null } : null,
        reward_options: [],
        min_redemption: thresholdFor(u.category),
    };
}

// ---- actions ---------------------------------------------------------------------------------------------------

const NOT_HERE = {
    RESEND_VOUCHER: "This panel has no vouchers or redemption requests",
    REOPEN_REDEMPTION: "This panel has no vouchers or redemption requests",
    SEND_FRESH_SURVEY_LINK: "This panel has no fresh survey links: the member opens the survey from the dashboard",
    SEND_CHANGE_CONTACT_LINK: "The member changes their e-mail in Settings on this panel; there is no link to send",
};

async function creditSurvey(u, origin, b) {
    const response = await responseFor(u, origin, b.ref);
    // Only a survey the panel has a completion record for is ever credited.
    if (!response || surveyStatus(response.status) !== "complete") return { ok: false, detail: "The panel has no completion record for this survey" };
    const existing = await Reward.collection.findOne({ user: u._id, "reference.id": response._id });
    if (existing) return { ok: false, detail: `This survey is already in the ledger (${existing.status})` };
    const points = Math.min(Number(b.value) || 0, Number(response.points) || 0);
    if (points <= 0) return { ok: false, detail: "Nothing is owed for this survey" };
    try {
        // the same credit the member area's sync writes (lib/points.js): Pending until an admin approves it
        await Reward.credit({ user: u._id, origin, activity: `Survey: ${response.survey?.name || response.survey?.slug || "research survey"}`, reward: points, reference: { id: response._id, source: "Response" }, status: "Pending", isActive: true, isDeleted: false });
    } catch (e) {
        if (isDuplicate(e)) return { ok: false, detail: "This survey is already in the ledger" };
        throw e;
    }
    return { ok: true, detail: `Added ${points} survey points, waiting for the usual approval`, value: points };
}

async function creditProfileBonus(u, origin, b) {
    const { owed } = await profileState(u);
    let budget = Number(b.value) || 0;
    let total = 0;
    for (const { s, id } of owed) {
        const pts = Number(s.points);
        if (pts > budget) continue;
        try {
            await Reward.credit({ user: u._id, origin, activity: `Profile completed: ${s.name}`, reward: pts, reference: { id, source: "Profile" }, status: "Approved", isActive: true, isDeleted: false });
            total += pts;
            budget -= pts;
        } catch (e) {
            if (!isDuplicate(e)) throw e;
        }
    }
    return total > 0 ? { ok: true, detail: `Credited ${total} profile points`, value: total } : { ok: false, detail: "No profile points are owed" };
}

async function sendMemberMail(u, origin, kind) {
    if (memberType(u) === "teen") return { ok: false, detail: "Teen account: a person handles this" };
    if (!u.mail) return { ok: false, detail: "The member has no e-mail address" };
    const verified = u.isVerified?.email === "verified";
    if (kind === "verify" && verified) return { ok: false, detail: "The e-mail address is already verified" };
    // as the Forgot password page does: a member who never verified gets the verify link (it also sets the password)
    const [purpose, template] = kind === "reset" && verified ? ["reset-password", "forgot-password"] : ["verify-email", "respondent"];
    const raw = await issueToken(u._id, purpose, origin, null);
    const sent = await sendSegmentMail({ ...u, origin }, template, { otp: { code: raw } });
    if (!sent) return { ok: false, detail: "The e-mail could not be sent" };
    return { ok: true, detail: purpose === "reset-password" ? "Password reset link sent" : "Verification e-mail sent" };
}

async function unsubscribe(u, origin) {
    await User.collection.updateOne({ _id: u._id, origin }, { $set: { marketingOptIn: false, updatedAt: new Date() } });
    return { ok: true, detail: "Marketing e-mails switched off" };
}

async function run(u, origin, b) {
    if (NOT_HERE[b.action_code]) return { ok: false, detail: NOT_HERE[b.action_code] };
    const status = accountStatus(u);
    if (b.action_code !== "UNSUBSCRIBE_EMAILS" && !["active", "pending"].includes(status)) return { ok: false, detail: `The account is ${status}` };
    if (["CREDIT_POINTS", "CREDIT_BONUS"].includes(b.action_code) && status !== "active") return { ok: false, detail: `The account is ${status}` };
    switch (b.action_code) {
        case "CREDIT_POINTS": return creditSurvey(u, origin, b);
        case "CREDIT_BONUS": return creditProfileBonus(u, origin, b);
        case "SEND_RESET_LINK": return sendMemberMail(u, origin, "reset");
        case "RESEND_OTP": return sendMemberMail(u, origin, "verify");
        case "UNSUBSCRIBE_EMAILS": return unsubscribe(u, origin);
        default: return { ok: false, detail: "Unknown action" };
    }
}

/** Checks the body of POST /support/actions; anything outside the approved list is refused. */
export function parseAction(b = {}) {
    if (!ACTION_CODES.includes(b.action_code)) throw new AdminError("invalid_value", `action_code is one of ${ACTION_CODES.join(", ")}`, 422);
    const key = String(b.idempotency_key || "");
    if (!key || key.length > 200) throw new AdminError("invalid_value", "idempotency_key is required", 422);
    if (!isId(b.member_id)) throw new AdminError("not_found", "Member not found", 404);
    const value = b.value == null ? null : Number(b.value);
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > 100000)) throw new AdminError("invalid_value", "value is a whole number of points", 422);
    if (["CREDIT_POINTS", "CREDIT_BONUS"].includes(b.action_code) && !value) throw new AdminError("invalid_value", "value is required for a credit", 422);
    return { action_code: b.action_code, member_id: String(b.member_id), ref: clip(b.ref || "", 40), value, reason: clip(b.reason || "", 200), ticket_no: clip(b.ticket_no || "", 24), idempotency_key: key };
}

/** POST /support/actions: one approved action, once per idempotency key (a repeat returns the first result). */
export async function action(origin, body, actor) {
    const b = parseAction(body);
    const u = await loadMember(origin, b.member_id);
    await SupportAutoAction.init(); // the unique key index must exist before the first claim
    const claim = { origin, key: b.idempotency_key, actionCode: b.action_code, user: u._id, ref: b.ref, value: b.value, ticketNo: b.ticket_no, reason: b.reason, actor: String(actor || ""), state: "running" };
    try {
        await SupportAutoAction.collection.insertOne({ ...claim, isActive: true, isDeleted: false, createdAt: new Date(), updatedAt: new Date() });
    } catch (e) {
        if (!isDuplicate(e)) throw e;
        const first = await SupportAutoAction.collection.findOne({ origin, key: b.idempotency_key });
        if (first?.state === "done") return { ...first.result, repeated: true };
        return { ok: false, detail: "This action is still running", repeated: true };
    }
    let result;
    try {
        result = await run(u, origin, b);
    } catch (e) {
        result = { ok: false, detail: clip(`The panel could not do this: ${e?.message || "error"}`, 500) };
    }
    const out = { ok: result.ok === true, detail: clip(result.detail, 500) || undefined, ...(result.value ? { value: result.value } : {}) };
    await SupportAutoAction.collection.updateOne({ origin, key: b.idempotency_key }, { $set: { state: "done", result: out, updatedAt: new Date() } });
    return out;
}
