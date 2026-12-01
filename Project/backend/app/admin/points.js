// Points (super admin spec module 6): manual adjustments with four eyes and the approvals queue. Ported from the MFR
// backend (app/admin/points.js) for MADP issue #134.
//
// This panel's points are its Reward ledger (lib/points.js, members.js ledgerEntries, and the member area's
// GET /me/points). An applied adjustment therefore becomes one more Approved Reward row (reference source
// "Adjustment"; a deduction is a negative row like a payout), so the member's own balance and MADP's ledger both show it. A pending one only waits in
// PointsAdjustment until a second admin decides. This panel has no points holds, so holds are an empty list and
// creating one is refused (routes.js).
import mongoose from "mongoose";
import { User, PointsAdjustment, Reward } from "../model/index.js";
import { ledgerEntries, balances } from "./members.js";
import { AdminError } from "./http.js";

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));
export const REASON_CODES = ["goodwill", "survey_credit_missing", "survey_reversal", "fraud_reversal", "duplicate_payment", "support_fix", "migration", "other"];
export const ADJUSTMENT = "adjustment";

const view = (a, u) => ({
    id: String(a._id), member: String(a.user), memberName: u ? [u.name?.first, u.name?.last ? `${String(u.name.last)[0]}.` : ""].filter(Boolean).join(" ") : null,
    points: a.points, reasonCode: a.reasonCode, note: a.note || "", status: a.status, requestedBy: a.requestedBy,
    decidedBy: a.decidedBy || null, decidedAt: a.decidedAt || null, decisionNote: a.decisionNote || "", createdAt: a.createdAt,
});

/** The Approved Reward row an applied adjustment becomes (once per adjustment: the ledger is unique per reference). */
async function credit(a, origin) {
    const row = { user: oid(a.user), origin, activity: `Adjustment: ${a.reasonCode}`, reference: { id: a._id, source: "Adjustment" }, status: "Approved", isActive: true, isDeleted: false };
    try {
        if (a.points > 0) await Reward.credit({ ...row, reward: a.points });
        else await Reward.debit({ ...row, reward: -a.points, activity: row.activity });
    } catch (e) {
        if (e?.code === 11000 || /already credited/i.test(e?.message || "")) return;
        if (/insufficient/i.test(e?.message || "")) throw new AdminError("insufficient", "The member does not have that many points", 409);
        throw e;
    }
}

/**
 * Adjust a member's points. `needsApproval` is decided by MADP from the brand's four-eyes amount; the panel then keeps
 * the adjustment pending until a different admin approves it. A deduction can't take the balance below zero.
 */
export async function adjust(origin, memberId, { points, reasonCode, note, needsApproval } = {}, actor) {
    if (!isId(memberId)) throw new AdminError("not_found", "Member not found", 404);
    const p = Number(points);
    if (!Number.isInteger(p) || p === 0 || Math.abs(p) > 10_000_000) throw new AdminError("invalid_value", "points is a whole number, not 0");
    if (!REASON_CODES.includes(reasonCode)) throw new AdminError("invalid_value", `reasonCode is one of ${REASON_CODES.join(", ")}`);
    if (!note || String(note).trim().length < 5) throw new AdminError("reason_required", "A note is required");
    const u = await User.findOne({ _id: oid(memberId), origin, isDeleted: { $ne: true } }).select("category name").lean();
    if (!u) throw new AdminError("not_found", "Member not found", 404);
    const before = balances(await ledgerEntries(u, origin));
    if (p < 0 && before.available + p < 0) throw new AdminError("insufficient", `The member has ${before.available} points available`, 409);
    const a = await PointsAdjustment.create({ origin, user: u._id, points: p, reasonCode, note: String(note).trim(), status: needsApproval ? "pending" : "applied", requestedBy: actor, ...(needsApproval ? {} : { decidedBy: actor, decidedAt: new Date() }) });
    if (!needsApproval) await credit(a, origin);
    const after = needsApproval ? before : balances(await ledgerEntries(u, origin));
    return { adjustment: view(a, u), before: { available: before.available }, after: { available: after.available } };
}

export async function approvals(origin, { status = "pending" } = {}) {
    const rows = await PointsAdjustment.find({ origin, ...(status === "all" ? {} : { status }) }).sort({ createdAt: -1 }).limit(200).lean();
    const users = await User.find({ _id: { $in: rows.map((r) => r.user) }, origin }).select("name").lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    return rows.map((a) => view(a, byId.get(String(a.user))));
}

/** Approve or reject a pending adjustment. The admin who asked for it cannot decide it. */
export async function decide(origin, id, { decision, note } = {}, actor) {
    if (!isId(id)) throw new AdminError("not_found", "Not found", 404);
    if (!["approve", "reject"].includes(decision)) throw new AdminError("invalid_value", "decision is approve or reject");
    const a = await PointsAdjustment.findOne({ _id: oid(id), origin }).lean();
    if (!a) throw new AdminError("not_found", "Not found", 404);
    if (a.status !== "pending") throw new AdminError("bad_transition", `Already ${a.status}`, 409);
    if (a.requestedBy === actor) throw new AdminError("four_eyes", "A second admin must approve this", 409);
    if (decision === "approve" && a.points < 0) {
        const u = await User.findOne({ _id: a.user, origin }).select("category").lean();
        const b = balances(await ledgerEntries(u, origin));
        if (b.available + a.points < 0) throw new AdminError("insufficient", `The member has ${b.available} points available`, 409);
    }
    const status = decision === "approve" ? "applied" : "rejected";
    const r = await PointsAdjustment.updateOne({ _id: a._id, origin, status: "pending" }, { $set: { status, decidedBy: actor, decidedAt: new Date(), decisionNote: String(note || "").slice(0, 500) } });
    if (!r.modifiedCount) throw new AdminError("bad_transition", "Already decided", 409);
    if (status === "applied") await credit(a, origin);
    return { before: { status: "pending" }, after: { status }, points: a.points, member: String(a.user) };
}

/** This panel has no points holds: always an empty list. */
export async function listHolds() {
    return [];
}

/** An approved engagement idea's points (admin/engagement.js): one Approved Reward row per idea (the ledger is unique per reference). */
export async function creditTask(origin, userId, refId, title, points) {
    try {
        await Reward.credit({ user: oid(userId), origin, activity: `Task: ${title}`, reward: points, reference: { id: oid(refId), source: "Task" }, status: "Approved", isActive: true, isDeleted: false });
    } catch (e) {
        if (e?.code === 11000 || /already credited/i.test(e?.message || "")) return;
        throw e;
    }
}
