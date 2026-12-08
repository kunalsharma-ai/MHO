// Follow MHO on social media, for bonus points. These routes were called by the member area ("Follow MHO on social
// media" on Referrals and the dashboard's Next steps) and by /admin/socials, but this API never had them, so the
// member section stayed empty and the dashboard link only opened the Referrals page (2026-12-07).
//
//   GET  /api/v1/socials                       MHO's pages to follow; for a signed-in member each with their own status
//   POST /api/v1/socials                       admin: every page, active or not (Edit Socials list)
//   PUT  /api/v1/socials        and /:id       admin: add a page / change one (platform, url, icon, iconspecs.color, points)
//   GET  /api/v1/socials/:id                   admin: one page
//   POST /api/v1/follow-social/verify          member: platform, socialId, screenshot (multipart image, up to 5 MB)
//   GET  /api/v1/follow-social/verify          member: their own requests; admin: every request (Manage Reward Requests)
//   PATCH /api/v1/follow-social/verify/:id     admin: { status: "approve" | "reject" }; approving credits the points once
//   GET  /api/v1/follow-social/screenshot/:id  admin: the screenshot of a request
// Answers are { status, message, data }.
import express from "express";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import mongoose from "mongoose";
import { Social, SocialFollow, Reward, User } from "../../model/index.js";
import { requireAdmin, requireMember, optionalMember } from "../../../utils/access.js";

const ok = (res, message, data) => res.json({ status: "success", message, data });
const bad = (res, code, message) => res.status(code).json({ status: "error", message, data: [] });
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => { console.error("socials:", e.message); bad(res, 500, "Something went wrong. Please try again."); });
const live = { isActive: { $ne: false }, isDeleted: { $ne: true } };
const norm = (v) => String(v ?? "").trim().toLowerCase();

// MHO's official pages (the website footer, Project/frontend-1/src/config/site.js), used until an admin sets them
export const DEFAULT_SOCIALS = [
    { platform: "Instagram", url: "https://www.instagram.com/myhealthopinions/", icon: "fa-instagram", iconspecs: { color: "#E1306C" }, points: 50 },
    { platform: "Facebook", url: "https://www.facebook.com/myhealthopinions/", icon: "fa-facebook", iconspecs: { color: "#1877F2" }, points: 50 },
    { platform: "LinkedIn", url: "https://www.linkedin.com/company/myhealthopinions/", icon: "fa-linkedin", iconspecs: { color: "#0A66C2" }, points: 50 },
    { platform: "YouTube", url: "https://www.youtube.com/@MyHealthOpinions", icon: "fa-youtube", iconspecs: { color: "#FF0033" }, points: 50 },
    { platform: "Twitter", url: "https://x.com/MHO_Community", icon: "fa-x-twitter", iconspecs: { color: "#111111" }, points: 50 },
];
async function pagesFor(origin) {
    let rows = await Social.find({ origin, ...live }).sort({ sortOrder: 1, createdAt: 1 }).lean();
    if (!rows.length && !(await Social.exists({ origin }))) {
        await Social.insertMany(DEFAULT_SOCIALS.map((s, i) => ({ ...s, origin, sortOrder: i })));
        rows = await Social.find({ origin, ...live }).sort({ sortOrder: 1, createdAt: 1 }).lean();
    }
    return rows;
}
const page = (s) => ({ _id: s._id, platform: s.platform, url: s.url, link: s.url, icon: s.icon, iconspecs: s.iconspecs || {}, points: Number(s.points) || 0, isActive: s.isActive !== false });

export const socials = express.Router();
socials.get("/", optionalMember, wrap(async (req, res) => {
    const rows = (await pagesFor(req.origin)).map(page);
    if (req.user?._id) {
        const mine = await SocialFollow.find({ origin: req.origin, user: req.user._id, ...live }).sort({ createdAt: -1 }).lean();
        for (const r of rows) {
            const last = mine.find((m) => m.platform === norm(r.platform));
            const approved = mine.some((m) => m.platform === norm(r.platform) && m.status === "approved");
            r.status = approved ? "approved" : last?.status || "";
        }
    }
    ok(res, "", rows);
}));
socials.post("/", requireAdmin, wrap(async (req, res) => {
    await pagesFor(req.origin);
    ok(res, "", (await Social.find({ origin: req.origin, isDeleted: { $ne: true } }).select("+isActive").sort({ sortOrder: 1, createdAt: 1 }).lean()).map(page));
}));
const fields = (b = {}) => {
    const out = {};
    if (b.platform !== undefined) out.platform = String(b.platform).trim().slice(0, 60);
    if (b.url !== undefined) {
        const u = String(b.url).trim();
        if (u && !/^https:\/\/[^\s]+$/i.test(u)) throw Object.assign(new Error("The URL must start with https://"), { code: 422 });
        out.url = u;
    }
    if (b.icon !== undefined) out.icon = String(b.icon).trim().slice(0, 60);
    if (b.iconspecs?.color !== undefined) out["iconspecs.color"] = String(b.iconspecs.color).trim().slice(0, 30);
    if (b.points !== undefined) {
        const n = Number(b.points);
        if (!Number.isFinite(n) || n < 0 || n > 100000) throw Object.assign(new Error("Points must be a number from 0 to 100000"), { code: 422 });
        out.points = n;
    }
    if (b.isActive !== undefined) out.isActive = b.isActive !== false && b.isActive !== "false";
    return out;
};
const save = (id) => wrap(async (req, res) => {
    let f;
    try { f = fields(req.body); } catch (e) { return bad(res, e.code || 422, e.message); }
    if (!id(req)) {
        if (!f.platform) return bad(res, 422, "Please give the platform name.");
        const doc = await Social.create({ ...f, origin: req.origin, iconspecs: { color: f["iconspecs.color"] || "" } });
        return ok(res, "Social page added.", [page(doc.toObject())]);
    }
    if (!mongoose.isValidObjectId(id(req))) return bad(res, 404, "Not found");
    const doc = await Social.findOneAndUpdate({ _id: id(req), origin: req.origin }, { $set: f }, { new: true }).lean();
    if (!doc) return bad(res, 404, "Not found");
    ok(res, "Social page saved.", [page(doc)]);
});
socials.put("/", requireAdmin, save((req) => req.body?._id));
socials.put("/:id", requireAdmin, save((req) => req.params.id));
socials.get("/:id", requireAdmin, wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return bad(res, 404, "Not found");
    const doc = await Social.findOne({ _id: req.params.id, origin: req.origin }).lean();
    return doc ? ok(res, "", page(doc)) : bad(res, 404, "Not found");
}));

// ---- follow requests ---------------------------------------------------------------------------------------------------
// Where screenshots go. The API runs as the "node" user in /app (backend Dockerfile), so the old fixed folder
// /src/public/social/screenshots (docker-compose mounts ./uploads there, which the server creates owned by root) could
// not be written: every "Verify" ended in "Something went wrong" (issue #114). The first folder that can be written is
// used, and screenshots are read back from any of them. Keep MHO_SOCIAL_SHOTS (or the mounted folder) writable by
// uid 1000 so screenshots survive a redeploy; the fallbacks inside the container do not.
const SHOT_DIRS = [...new Set([
    process.env.MHO_SOCIAL_SHOTS,
    "/src/public/social/screenshots",
    path.join(process.cwd(), "uploads", "social"),
    path.join(os.tmpdir(), "mho-social-screenshots"),
].filter(Boolean))];
async function storeShot(name, shot) {
    let last;
    for (const dir of SHOT_DIRS) {
        try {
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(dir, name);
            if (typeof shot.mv === "function") await shot.mv(file);
            else fs.writeFileSync(file, shot.data);
            return file;
        } catch (e) {
            last = e;
        }
    }
    throw last || new Error("no folder for screenshots");
}
export const findShot = (name) => SHOT_DIRS.map((d) => path.join(d, path.basename(name))).find((f) => fs.existsSync(f)) || "";
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX = 5 * 1024 * 1024;
const row = (f, u) => ({
    _id: f._id, platform: f.platform, socialId: f.socialId, status: f.status, points: f.points, screenshot: f.screenshot ? String(f._id) : "",
    createdAt: f.createdAt, updatedAt: f.updatedAt, verifiedAt: f.decidedAt || null,
    user: String(f.user), created: { By: u ? { _id: String(u._id), name: u.name, mail: u.mail } : { _id: String(f.user) } },
});

export const follow = express.Router();
follow.post("/verify", requireMember, wrap(async (req, res) => {
    const platform = norm(req.body?.platform);
    const socialId = String(req.body?.socialId ?? "").trim();
    const shot = req.files?.screenshot;
    const pages = await pagesFor(req.origin);
    const target = pages.find((p) => norm(p.platform) === platform);
    if (!target) return bad(res, 422, "Please choose one of our social pages.");
    if (!socialId || socialId.length > 200) return bad(res, 422, "Please enter your username or profile link.");
    if (!shot || Array.isArray(shot)) return bad(res, 422, "Please attach one screenshot.");
    const ext = TYPES[shot.mimetype];
    if (!ext) return bad(res, 422, "The screenshot must be a JPG, PNG or WebP image.");
    if (shot.size > MAX || shot.data?.length > MAX) return bad(res, 422, "The screenshot is too large. Please keep it under 5 MB.");
    const open = await SocialFollow.findOne({ origin: req.origin, user: req.user._id, platform, status: { $in: ["pending", "approved"] }, ...live }).lean();
    if (open?.status === "approved") return bad(res, 409, "This follow is already verified and rewarded.");
    if (open?.status === "pending") return bad(res, 409, "Your request for this page is waiting for verification.");
    const name = `${crypto.randomBytes(12).toString("hex")}.${ext}`;
    try {
        await storeShot(name, shot);
    } catch (e) {
        console.error("socials: the screenshot could not be stored:", e.message);
        return bad(res, 500, "Your screenshot could not be saved. Please try again in a few minutes.");
    }
    const doc = await SocialFollow.create({ origin: req.origin, user: req.user._id, platform, socialId, screenshot: name, points: Number(target.points) || 0, status: "pending" });
    ok(res, "Sent for verification. An admin will review it soon.", [row(doc.toObject())]);
}));
follow.get("/verify", requireMember, wrap(async (req, res) => {
    const q = { origin: req.origin, ...live, ...(req.isAdmin ? {} : { user: req.user._id }) };
    const list = await SocialFollow.find(q).sort({ createdAt: -1 }).limit(2000).lean();
    const users = await User.find({ _id: { $in: [...new Set(list.map((f) => String(f.user)))] } }).select("name mail").lean();
    const by = Object.fromEntries(users.map((u) => [String(u._id), u]));
    ok(res, "", list.map((f) => row(f, by[String(f.user)])));
}));
follow.patch("/verify/:id", requireAdmin, wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return bad(res, 404, "Not found");
    const want = norm(req.body?.status);
    const status = want === "approve" || want === "approved" ? "approved" : want === "reject" || want === "rejected" ? "rejected" : "";
    if (!status) return bad(res, 422, "Status must be approve or reject.");
    const f = await SocialFollow.findOne({ _id: req.params.id, origin: req.origin }).lean();
    if (!f) return bad(res, 404, "Not found");
    if (f.status === "approved" && status === "rejected") return bad(res, 409, "This request was already approved and its points credited.");
    await SocialFollow.updateOne({ _id: f._id }, { $set: { status, decidedAt: new Date(), decidedBy: req.user?._id && mongoose.isValidObjectId(req.user._id) ? req.user._id : undefined } });
    if (status === "approved" && Number(f.points) > 0) {
        try {
            await Reward.credit({ user: f.user, origin: f.origin, activity: `Social follow: ${f.platform}`, reward: Number(f.points), reference: { id: f._id, source: "Social" }, status: "Approved" });
        } catch (e) {
            if (!/already credited/i.test(e.message)) throw e;
        }
    }
    ok(res, status === "approved" ? "Approved. The points were credited." : "Rejected.", []);
}));
follow.get("/screenshot/:id", requireAdmin, wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return bad(res, 404, "Not found");
    const f = await SocialFollow.findOne({ _id: req.params.id, origin: req.origin }).lean();
    const file = f?.screenshot ? findShot(f.screenshot) : "";
    if (!file) return bad(res, 404, "Not found");
    res.set("Cache-Control", "private, no-store");
    res.sendFile(file);
}));
