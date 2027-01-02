// Teen Panel (super admin spec module 13) for MADP issue #134.
//
// On this panel a teen is a "minor patient" member, and the parent's approval is a GuardianLink (app/lib/guardian.js):
// pending until the parent opens the single-use link from their own login, then approved or declined; a link can be
// revoked. MADP's Teen Panel and registration pipeline screens read that here, mapped onto the contract's eleven
// statuses. Parent e-mails stay masked unless MADP asks for `full` (admins with pii.view; MADP logs it).
//
// Revoking a teen's links is the one action served here: the parent's link stops working and, until a parent approves
// again, the teen can't answer (guardian.js "parent-approval-pending"). The other MFR actions (approve, cancel, renew,
// remind, move to adult, close) send parent e-mails or change the account in this panel's own flow, so from MADP they
// answer 501 "not available on this panel yet" (routes.js).
import mongoose from "mongoose";
import { User, GuardianLink } from "../model/index.js";
import { AdminError } from "./http.js";
import { maskEmail, birthYear } from "./mask.js";
import { MINOR_CATEGORY } from "../lib/guardian.js";

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));
const DAY = 86400000;
const STUCK_DAYS = 7;
const EXPIRING_HOURS = 48;
const yes = (v) => v === true || v === 1 || v === "1" || v === "true";
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The contract's teen registration statuses (MFR teen/rules.js STATUS). */
export const STATUSES = ["initial_registration", "pending_guardian_approval", "guardian_approved", "pending_onboarding", "pending_consent", "manual_review", "pending_password", "active", "rejected", "expired", "cancelled"];
const FINAL = ["active", "rejected", "cancelled"];

export function ageOn(dob, now = new Date()) {
    const d = new Date(dob);
    if (!dob || isNaN(d)) return null;
    let a = now.getUTCFullYear() - d.getUTCFullYear();
    if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) a -= 1;
    return a;
}
export function eighteenth(dob) {
    const d = new Date(dob);
    if (!dob || isNaN(d)) return null;
    return new Date(Date.UTC(d.getUTCFullYear() + 18, d.getUTCMonth(), d.getUTCDate()));
}
const short = (u) => [u?.name?.first, u?.name?.last ? `${String(u.name.last)[0]}.` : ""].filter(Boolean).join(" ");
const reference = (u) => `MHO-TN-${String(u._id).slice(-6).toUpperCase()}`;

/** The teen's registration state from their latest GuardianLink, as one of the contract's statuses. */
export function statusOf(u, link, now = new Date()) {
    if (u.accountStatus === "suspended") return "cancelled";
    if (!link) return "initial_registration";
    if (link.status === "approved") return u.accountStatus === "pending" ? "pending_password" : "active";
    if (link.status === "declined") return "rejected";
    if (link.status === "revoked") return "cancelled";
    if (link.expiresAt && new Date(link.expiresAt) < now) return "expired";
    return link.sentAt ? "pending_guardian_approval" : "initial_registration";
}

function timeline(u, links) {
    const t = [{ status: "initial_registration", at: u.createdAt, note: null }];
    for (const l of [...links].reverse()) {
        if (l.sentAt) t.push({ status: "pending_guardian_approval", at: l.sentAt, note: null });
        if (l.decidedAt) t.push({ status: l.status === "approved" ? "guardian_approved" : l.status === "declined" ? "rejected" : "cancelled", at: l.decidedAt, note: null });
        else if (l.status === "revoked") t.push({ status: "cancelled", at: l.updatedAt, note: "Parent link revoked" });
    }
    return t.filter((h) => h.at).sort((a, b) => new Date(a.at) - new Date(b.at)).map((h) => ({ status: h.status, at: h.at, by: null, note: h.note }));
}

const TEEN_FIELDS = "name dob category createdAt updatedAt accountStatus";
const teenQuery = (origin) => ({ origin, category: MINOR_CATEGORY, isDeleted: { $ne: true } });

async function linksFor(origin, ids) {
    const rows = await GuardianLink.find({ origin, minor: { $in: ids } }).sort({ requestedAt: -1, _id: -1 }).lean();
    const all = new Map();
    for (const l of rows) {
        const k = String(l.minor);
        if (!all.has(k)) all.set(k, []);
        all.get(k).push(l);
    }
    return all;
}

function teenView(u, links, now, full = false) {
    const t18 = eighteenth(u.dob);
    const link = links[0] || null;
    return {
        id: String(u._id), name: short(u), birthYear: birthYear(u.dob), age: ageOn(u.dob, now), turns18: t18,
        daysTo18: t18 ? Math.ceil((t18 - now) / DAY) : null, memberStatus: u.accountStatus || null,
        adultMove: null,
        registration: { reference: reference(u), status: statusOf(u, link, now), activatedAt: link?.status === "approved" ? link.decidedAt || null : null },
        guardian: link ? { relation: null, email: full ? link.parentEmail : maskEmail(link.parentEmail), firstName: "" } : null,
    };
}

/** Teens of the brand. `turning18=<days>` keeps those whose 18th birthday is within that many days (or already past). */
export async function list(origin, q = {}) {
    const now = new Date();
    const f = teenQuery(origin);
    if (q.stage === "turning_adult") return { total: 0, due: 0, items: [] };
    if (q.turning18 !== undefined) {
        const days = Math.min(365, Math.max(0, Number(q.turning18) || 30));
        const limit = new Date(now.getTime() + days * DAY);
        limit.setUTCFullYear(limit.getUTCFullYear() - 18);
        f.dob = { $lte: limit };
    }
    const users = await User.find(f).select(TEEN_FIELDS).sort({ dob: 1 }).limit(500).lean();
    const links = await linksFor(origin, users.map((u) => u._id));
    const items = users.map((u) => teenView(u, links.get(String(u._id)) || [], now));
    return { total: items.length, due: items.filter((x) => x.age !== null && x.age >= 18).length, items };
}

/** One teen: registration history, what the parent agreed to (names and dates, never the IP) and the parent links. */
export async function get(origin, id) {
    if (!isId(id)) throw new AdminError("not_found", "Not found", 404);
    const u = await User.findOne({ _id: oid(id), ...teenQuery(origin) }).select(TEEN_FIELDS).lean();
    if (!u) throw new AdminError("not_found", "Not found", 404);
    const links = (await linksFor(origin, [u._id])).get(String(u._id)) || [];
    const consents = links.filter((l) => l.status === "approved" && l.decidedAt).map((l) => ({ party: "guardian", version: null, acceptedAt: l.decidedAt, accepted: (l.accepted || []).map((a) => a.name) }));
    return {
        ...teenView(u, links, new Date()),
        history: timeline(u, links),
        consents,
        links: links.slice(0, 20).map((l) => ({ purpose: "approval", createdAt: l.requestedAt || l.createdAt, expiresAt: l.expiresAt || null, used: ["approved", "declined"].includes(l.status), revoked: l.status === "revoked" })),
        rewardsWaitingForGuardian: 0,
    };
}

/** Stop a teen's parent links (e.g. the parent asks, or a link went to the wrong inbox). */
export async function revokeLinks(origin, id, reason) {
    if (!isId(id)) throw new AdminError("not_found", "Not found", 404);
    if (!reason || String(reason).trim().length < 5) throw new AdminError("reason_required", "A reason is required");
    if (!(await User.exists({ _id: oid(id), ...teenQuery(origin) }))) throw new AdminError("not_found", "Not found", 404);
    const r = await GuardianLink.updateMany({ minor: oid(id), origin, status: { $in: ["pending", "approved"] } }, { $set: { status: "revoked", tokenHash: null } });
    return { revoked: r.modifiedCount };
}

/** Registration pipeline: counts for all eleven statuses and the open registrations (or one status). */
export async function pipeline(origin, q = {}) {
    const now = new Date();
    const f = teenQuery(origin);
    const born = Number(q.birthYear);
    if (born >= 1990 && born <= 2100) f.dob = { $gte: new Date(Date.UTC(born, 0, 1)), $lt: new Date(Date.UTC(born + 1, 0, 1)) };
    const text = String(q.q || "").trim().slice(0, 80);
    if (text) {
        const re = new RegExp(esc(text), "i");
        const byParent = await GuardianLink.find({ origin, parentEmail: re }).select("minor").limit(500).lean();
        f.$or = [{ "name.first": re }, { _id: { $in: byParent.map((l) => l.minor) } }];
    }
    const users = await User.find(f).select(TEEN_FIELDS).sort({ updatedAt: -1 }).limit(5000).lean();
    const links = await linksFor(origin, users.map((u) => u._id));
    const all = users.map((u) => { const ls = links.get(String(u._id)) || []; return { u, ls, status: statusOf(u, ls[0], now) }; });
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const r of all) counts[r.status] += 1;
    const changedAt = (r) => new Date(r.ls[0]?.updatedAt || r.u.updatedAt || r.u.createdAt).getTime();
    const expiresSoon = (r) => r.status === "pending_guardian_approval" && r.ls[0]?.expiresAt && new Date(r.ls[0].expiresAt) - now <= EXPIRING_HOURS * 36e5;
    const open = all.filter((r) => !FINAL.includes(r.status) && r.status !== "expired");
    let pick;
    if (q.status && STATUSES.includes(String(q.status))) pick = all.filter((r) => r.status === String(q.status));
    else pick = all.filter((r) => !FINAL.includes(r.status));
    const hours = Number(q.expiring);
    if (hours > 0) pick = all.filter((r) => r.status === "pending_guardian_approval" && r.ls[0]?.expiresAt && new Date(r.ls[0].expiresAt) - now <= Math.min(hours, 24 * 30) * 36e5);
    const stuck = Number(q.stuckDays);
    if (stuck > 0) pick = pick.filter((r) => r.status !== "expired" && now - changedAt(r) >= Math.min(stuck, 365) * DAY);
    const full = yes(q.full);
    return {
        counts,
        todo: { manualReview: 0, expiringSoon: all.filter(expiresSoon).length, stuck: open.filter((r) => now - changedAt(r) >= STUCK_DAYS * DAY).length, expired: counts.expired, stuckDays: STUCK_DAYS, expiringHours: EXPIRING_HOURS },
        items: pick.slice(0, 200).map(({ u, ls, status }) => {
            const history = timeline(u, ls);
            const last = history[history.length - 1] || {};
            return {
                id: String(u._id), reference: reference(u), status, teenId: String(u._id), teen: short(u), birthYear: birthYear(u.dob),
                guardian: { relation: null, email: ls[0] ? (full ? ls[0].parentEmail : maskEmail(ls[0].parentEmail)) : "" },
                expiresAt: ls[0]?.expiresAt || null, createdAt: u.createdAt, updatedAt: u.updatedAt,
                daysWaiting: Math.max(0, Math.floor((now - changedAt({ u, ls })) / DAY)),
                lastNote: last.note || null, lastBy: null, timeline: history.slice(-15),
                actions: [],
            };
        }),
    };
}

/* ------------------------------------------------------------------------------ parents and teen surveys (1.24.0) */
// Teens who may take a survey today, and the parent who gave the permission (Kunal, 2 Jan 2027). A parent is listed only
// while the permission is active and the teen is 13 to 17; one who said no, withdrew or never answered is never handed
// out. Being listed here is not a yes to surveys of their own: `surveys` is the parent's own answer to that separate,
// optional question on the consent page (since 1.25.0), null when they left it open.
const PARENTS_PAGE = 500;
const teenBorn = (now) => {
    const back = (years) => new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()));
    return { $gt: back(18), $lte: back(13) };
};
const whole = (v, d, max) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : d; };

/** The parent's own answer about surveys for themselves, as MADP gets it: {answer: yes|no, at} or null. */
const surveysView = (s) => (["yes", "no"].includes(s?.answer) && s.at ? { answer: s.answer, at: s.at } : null);

async function permitted(origin, only = null, now = new Date()) {
    const users = await User.find({
        ...teenQuery(origin), dob: teenBorn(now), isActive: { $ne: false }, memberStatus: { $in: [null, "active"] },
        ...(only ? { _id: { $in: only.filter(isId).map(oid) } } : {}),
    }).select(`${TEEN_FIELDS} address timezone`).sort({ _id: 1 }).lean();
    const links = await linksFor(origin, users.map((u) => u._id));
    const active = users.filter((u) => statusOf(u, links.get(String(u._id))?.[0], now) === "active");
    // here the parent approves from their own member account, so the name and the time zone are that account's
    const ids = active.map((u) => links.get(String(u._id))[0].parent).filter(Boolean);
    const own = new Map((await User.find({ origin, _id: { $in: ids }, isDeleted: { $ne: true }, memberStatus: { $in: [null, "active"] } }).select("name mail address timezone").lean()).map((p) => [String(p._id), p]));
    return active.map((u) => {
        const link = links.get(String(u._id))[0], p = own.get(String(link.parent));
        return {
            teenId: String(u._id), relation: null, firstName: p?.name?.first || "", lastName: p?.name?.last || "", email: p?.mail || link.parentEmail,
            memberId: p ? String(p._id) : null, country: p?.address?.[0]?.country || u.address?.[0]?.country || null,
            timezone: p?.timezone || u.timezone || null, permissionAt: link.decidedAt || null,
            surveys: surveysView(link.surveys),
        };
    });
}

/** GET /teens/parents: one row per teen. */
export async function parents(origin, q = {}) {
    const page = whole(q.page, 1, 100000), pageSize = whole(q.limit, 200, PARENTS_PAGE);
    const rows = await permitted(origin);
    return { total: rows.length, page, pageSize, items: rows.slice((page - 1) * pageSize, page * pageSize) };
}

/** Which of these members are teens with an active permission (partnerSurveys.js gives nobody else under 18 a survey). */
export async function teensAllowed(origin, ids) {
    return new Set((await permitted(origin, ids)).map((r) => r.teenId));
}
