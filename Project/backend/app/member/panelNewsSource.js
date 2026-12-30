// What is new for one member of this panel (panelNews.js): the dates of surveys and profiles that came after `from` and that
// they can still do. The same rules as the Surveys page (lib/dashboard.js surveysFor) and the pop-up for unfinished
// profiles (profilePromptPending.js). Dates only: a name could tell something about a person's health and never leaves
// this file.
import mongoose from "mongoose";
import { Profile, Response, Survey } from "../model/index.js";
import { openCards } from "../admin/partnerSurveys.js";
import { surveysFor } from "../lib/dashboard.js";
import { categoryCondition } from "../lib/segmentMatch.js";
import { pendingFor } from "./profilePromptPending.js";

const live = { isActive: { $ne: false }, isDeleted: { $ne: true } };

export async function newSurveys({ origin, user }, from, now) {
    // most of the time nothing came since: three small questions before the whole Surveys page is worked out
    const since = { $gte: from };
    const [launched, invited, cards] = await Promise.all([
        Survey.exists({ origin, status: "active", ...live, $or: [{ createdAt: since }, { launchedAt: since }, { "active.from": since }] }),
        Response.exists({ origin, user: new mongoose.Types.ObjectId(String(user._id)), status: "invited", createdAt: since, ...live }),
        openCards(origin, user._id, now),
    ]);
    if (!launched && !invited && !cards.some((c) => c.createdAt >= from)) return [];
    const { available } = await surveysFor(user, { sections: [] });
    return available.map((s) => s.newAt).filter((at) => at && new Date(at) >= from);
}

export async function newProfiles(req, from) {
    // openedAt: when a profile made in MADP was switched on; one from the question bank is open when it is made
    const category = await categoryCondition(Profile, req.origin, req.user.category);
    const fresh = await Profile.find({ origin: req.origin, category, ...live, $or: [{ openedAt: { $gte: from } }, { openedAt: null, createdAt: { $gte: from } }] }).select("slug openedAt createdAt").lean();
    if (!fresh.length) return [];
    const todo = new Set((await pendingFor(req))?.open || []);
    return fresh.filter((p) => todo.has(p.slug)).map((p) => p.openedAt || p.createdAt);
}
