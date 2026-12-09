// Points holds (MADP Points approvals & holds, admin/points.js): which of a member's points are held right now.
//
// This panel's points are its Reward ledger (lib/points.js). A hold names one entry, as on the MFR backend:
//   source "reward"  a Reward row, by its _id (what MADP's ledger lists)
//   source "survey"  a completed Response; it holds the Reward row that credits it (reference.id = the response)
// While a hold is open (releasedAt not set) the row's points are left out of the balance: MADP's ledger shows it
// "on hold", and the member's GET /me/points shows it with the member note only, never the internal reason.
import mongoose from "mongoose";

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const key = (source, id) => `${source}:${id}`;

/** The member's open holds, keyed by "source:entry". */
export async function openHolds(userId, origin) {
    const rows = await mongoose.model("PointsHold").collection
        .find({ user: oid(userId), origin, releasedAt: null, isDeleted: { $ne: true } }).toArray();
    return new Map(rows.map((h) => [key(h.source, String(h.entry)), h]));
}

/** The open hold on one Reward row (raw row: _id, reference), or null. */
export function holdOf(held, row) {
    if (!held.size) return null;
    return held.get(key("reward", String(row._id)))
        || (row.reference?.source === "Response" && row.reference?.id ? held.get(key("survey", String(row.reference.id))) : null)
        || null;
}
