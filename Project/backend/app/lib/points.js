// Member points, kept in ONE place: the Reward ledger (model/Rewards.js, one row per credit or payout).
//
// Before this file the member area added points up in the browser from fields the ledger does not have
// (points / remarks), and paid profiles with PUT /api/v1/rewards, which only throws "under development". So every
// header, dial and counter showed 0 and no profile was ever paid (Kunal, 2026-11-26).
//
// syncPoints(user) makes the ledger complete before it is read. Every credit has a fixed reference id, and the ledger
// has a unique index on (user, reference.id), so running it again never pays twice:
//   survey    each completed Response (its own _id, as controller/Response.js already credits it) .. Response.points
//   profile   each profile section the server counts as complete (lib/profileStatus.js) ........... its points (50 default)
//   referral  each friend who joined with the member's link and verified their email ............ 100
// Survey credits start "Pending" (an admin approves or rejects them on the Responses page); the others are "Approved".
// Rejected credits do not count. Payouts are negative rows (Reward.debit).
import crypto from "crypto";
import mongoose from "mongoose";
import { profileStatus } from "./profileStatus.js";
import { creditQuality } from "./qualityCredit.js";
import { openHolds, holdOf } from "./pointsHolds.js";
import { segmentOf } from "./segments.js";

export const PROFILE_POINTS = 50;
export const REFERRAL_POINTS = 100;
// Payout level per segment and value of a point. Kunal set the levels on 2026-12-29: patients and caregivers 20,000
// points ($20), healthcare professionals 50,000 points ($50), at 1,000 points = $1.00 (what all three panel designs show).
// Each can be changed per server without a code change: MHO_PAYOUT_THRESHOLD_PATIENT, _CAREGIVER, _HCP.
// MHO_PAYOUT_THRESHOLD (the old single setting) now only applies to a member whose category names no segment.
const envPoints = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
export const PAYOUT_THRESHOLDS = {
    patient: envPoints("MHO_PAYOUT_THRESHOLD_PATIENT", 20000),
    caregiver: envPoints("MHO_PAYOUT_THRESHOLD_CAREGIVER", 20000),
    hcp: envPoints("MHO_PAYOUT_THRESHOLD_HCP", 50000),
};
export const PAYOUT_THRESHOLD = envPoints("MHO_PAYOUT_THRESHOLD", PAYOUT_THRESHOLDS.patient);
/** The payout level for a member's category ("patient", "care giver", "healthcare professional", "minor patient"...). */
export const thresholdFor = (category) => PAYOUT_THRESHOLDS[segmentOf(category)] || PAYOUT_THRESHOLD;
export const CONVERSION_RATE = Number(process.env.MHO_POINTS_PER_USD) > 0 ? 1 / Number(process.env.MHO_POINTS_PER_USD) : 0.001;
const SOURCE = { survey: "Response", profile: "Profile", referral: "Referral" };

// a stable ObjectId for credits that have no record of their own (a profile section, a referred friend)
export const refId = (source, key) =>
    new mongoose.Types.ObjectId(crypto.createHash("sha1").update(`${source}:${key}`).digest("hex").slice(0, 24));

const norm = (v) => String(v ?? "").trim().toLowerCase();

async function credit(user, { activity, reward, id, source, status }) {
    const Reward = mongoose.model("Reward");
    if (!(Number(reward) > 0)) return false;
    try {
        await Reward.credit({ user: user._id, origin: user.origin, activity, reward: Number(reward), reference: { id, source }, status });
        return true;
    } catch (e) {
        if (e?.code === 11000 || /already credited/i.test(e?.message || "")) return false;
        throw e;
    }
}

// One sync per member at a time. The member area asks for the points from several places at once when a page opens
// (header, dashboard, the profile questionnaire); they now share one sync instead of each walking every profile.
// fresh: wait for a sync that is running and then run a new one (after an answer was saved, so it is counted).
const running = new Map();
export function syncPoints(user, { fresh = false } = {}) {
    const key = String(user?._id);
    const now = running.get(key);
    if (now && !fresh) return now;
    const job = (now ? now.catch(() => null) : Promise.resolve()).then(() => syncPointsNow(user));
    const mine = job.finally(() => { if (running.get(key) === mine) running.delete(key); });
    running.set(key, mine);
    return mine;
}

/** Credits everything the member has earned and is not in the ledger yet. Resolves to { added, profiles }. */
async function syncPointsNow(user) {
    const Reward = mongoose.model("Reward");
    const Response = mongoose.model("Response");
    const User = mongoose.model("User");
    const have = new Set((await Reward.find({ user: user._id }).select("reference.id").lean()).map((r) => String(r.reference?.id)));
    let added = 0;
    const add = async (row) => { if (!have.has(String(row.id)) && (await credit(user, row))) { have.add(String(row.id)); added += 1; } };

    // surveys
    const done = await Response.find({ user: user._id, status: "complete", isDeleted: { $ne: true } }).select("survey points").lean();
    for (const r of done) {
        await add({ id: r._id, source: SOURCE.survey, reward: r.points, activity: `Survey: ${r.survey?.name || r.survey?.slug || "research survey"}`, status: "Pending" });
    }

    // profile sections, with the same completion rules as the header and dashboard percentages
    const status = await profileStatus(user).catch(() => ({ sections: [] }));
    const complete = (status.sections || []).filter((s) => s.status === "complete");
    // a profile with nothing that applies to the member is complete but pays nothing (#85)
    for (const s of complete.filter((x) => !x.notApplicable)) {
        await add({ id: refId(SOURCE.profile, `${user._id}:${norm(s.slug)}`), source: SOURCE.profile, reward: Number(s.points) || PROFILE_POINTS, activity: `Profile completed: ${s.name}`, status: "Approved" });
    }

    // referred friends with a verified email
    const friends = await User.find({ referredBy: String(user._id), origin: user.origin, "isVerified.email": "verified" }).select("_id name").limit(1000).lean().catch(() => []);
    for (const f of friends) {
        await add({ id: refId(SOURCE.referral, `${user._id}:${f._id}`), source: SOURCE.referral, reward: REFERRAL_POINTS, activity: `Friend joined: ${f.name?.first || "a friend"}`, status: "Approved" });
    }
    // quality score for finished profiles and surveys, once MADP set this brand's quality settings (lib/qualityCredit.js)
    await creditQuality(user, { profiles: complete.map((s) => s.slug), surveys: done }).catch((e) => console.error("quality credit failed:", e.message));
    // profiles: the completed sections, so the section packages can mark their cards as done and paid
    return { added, profiles: complete.map((s) => ({ slug: s.slug, name: s.name, points: s.notApplicable ? 0 : Number(s.points) || PROFILE_POINTS })) };
}

const kindOf = (r) => (Number(r.reward) < 0 ? "payout" : ({ Response: "survey", Profile: "profile", Referral: "referral", Social: "social" })[r.reference?.source] || "other");

/**
 * The ledger as the member area shows it, newest first. A row an admin holds (lib/pointsHolds.js) has onHold, the
 * member note and the expected date; the internal reason never leaves the server.
 */
export async function ledgerFor(user) {
    const Reward = mongoose.model("Reward");
    const [rows, held] = await Promise.all([
        Reward.find({ user: user._id, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).lean(),
        user.origin ? openHolds(user._id, user.origin).catch(() => new Map()) : new Map(),
    ]);
    return rows.map((r) => {
        const h = Number(r.reward) > 0 && holdOf(held, r);
        return {
            _id: r._id, kind: kindOf(r), activity: r.activity, points: Number(r.reward) || 0, status: r.status,
            source: r.reference?.source || null, reference: r.reference?.id || null, createdAt: r.createdAt,
            ...(h ? { onHold: true, note: h.memberNote || "", expectedBy: h.expectedBy || null } : {}),
        };
    });
}

/**
 * Balance and breakdown. points = everything earned and not rejected, minus payouts. Rows on hold are counted in
 * heldPoints and left out of the total, approved and pending points until an admin releases them.
 */
export function summarize(rows, user) {
    const live = rows.filter((r) => r.status !== "Rejected");
    const sum = (list) => list.reduce((a, r) => a + r.points, 0);
    const earned = live.filter((r) => r.points > 0);
    const free = earned.filter((r) => !r.onHold);
    const paidOut = -sum(live.filter((r) => r.points < 0));
    const by = (k) => sum(earned.filter((r) => r.kind === k));
    const heldPoints = sum(earned.filter((r) => r.onHold));
    const points = sum(free) - paidOut;
    return {
        totalPoints: points,
        approvedPoints: sum(free.filter((r) => r.status === "Approved")) - paidOut,
        pendingPoints: sum(free.filter((r) => r.status === "Pending")),
        heldPoints,
        holds: earned.filter((r) => r.onHold).map((r) => ({ activity: r.activity, points: r.points, note: r.note, expectedBy: r.expectedBy })),
        redeemPoints: paidOut,
        respPoints: by("survey"),
        bySource: { survey: by("survey"), profile: by("profile"), referral: by("referral"), social: by("social"), other: by("other") },
        threshold: user ? thresholdFor(user.category) : PAYOUT_THRESHOLD,
        conversionRate: CONVERSION_RATE,
    };
}

/** The balance and the ledger, without syncing first. */
export async function readPoints(user) {
    const rows = await ledgerFor(user);
    return { ...summarize(rows, user), history: rows };
}

/** Sync, then read: what GET /api/v1/me/points answers. */
export async function pointsFor(user, { fresh = false } = {}) {
    const { added, profiles } = await syncPoints(user, { fresh });
    return { ...(await readPoints(user)), added, profiles };
}
