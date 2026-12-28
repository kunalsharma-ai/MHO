// Portal messages in the member area (the bell, Notifications and Messages pages): what the MHO team sent this member from
// MADP (admin/messages.js). A member only ever sees their own receipts of this brand; a withdrawn message is gone.
import mongoose from "mongoose";
import { AdminMessage, MessageReceipt } from "../model/index.js";

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));

/** The member's messages, newest first. */
export async function inbox(user, origin) {
    if (!isId(user?._id)) return [];
    const receipts = await MessageReceipt.find({ origin, user: oid(user._id) }).sort({ createdAt: -1 }).limit(100).lean();
    if (!receipts.length) return [];
    const msgs = await AdminMessage.find({ origin, _id: { $in: receipts.map((r) => r.message) }, status: "sent", isDeleted: { $ne: true } }).lean();
    const byId = new Map(msgs.map((m) => [String(m._id), m]));
    return receipts
        .filter((r) => byId.has(String(r.message)))
        .map((r) => {
            const m = byId.get(String(r.message));
            return { _id: String(m._id), title: m.title, subtitle: m.subtitle || "", message: m.body, cta: m.cta || "", ctaLabel: m.ctaLabel || "", style: m.style || "normal", read: Boolean(r.readAt), createdAt: m.sentAt || r.createdAt };
        })
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

/** Marks one of the member's own messages read. An unknown id, or somebody else's, changes nothing. */
export async function markRead(user, origin, id) {
    if (!isId(user?._id) || !isId(id)) return { read: false };
    const r = await MessageReceipt.updateOne({ origin, user: oid(user._id), message: oid(id), readAt: null }, { $set: { readAt: new Date() } });
    return { read: true, changed: r.modifiedCount > 0 };
}
