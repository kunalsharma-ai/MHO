import mongoose from "mongoose";
import { segmentFor } from "./segments.js";
import { journeyFor, latestConsent } from "./journey.js";
import { profileStatus, highlightsFor } from "./profileStatus.js";
import { refId } from "./points.js";
import { categoryCondition } from "./segmentMatch.js";
import { openCards } from "../admin/partnerSurveys.js";

const norm = (v) => String(v ?? "").trim().toLowerCase();
// same rule as new-module/Survey.js applyEligibility: every filter question must match one of the member's answers
const qualifies = (filters, answers) =>
    Object.entries(filters || {}).every(([question, allowed]) => {
        const allow = [].concat(allowed).map(norm);
        if (!allow.length) return true;
        const mine = [].concat(answers?.[question] ?? []).map(norm);
        return mine.some((a) => allow.includes(a));
    });

const NOT_RESEARCH = new Set(["welcome"]); // the onboarding questionnaire is not shown as a research survey

/**
 * The member's completed profile surveys (every profile that is NOT primary), for the survey history: status complete,
 * the points credited and the day they were credited (Reward ledger, lib/points.js). Primary profiles (basic,
 * financial, educational, professional) belong to My Profile and are never listed as surveys.
 */
async function profileSurveysDone(user, profile) {
    const done = (profile?.sections || []).filter((s) => !s.primary && s.status === "complete");
    if (!done.length) return [];
    const Reward = mongoose.models.Reward;
    const ids = done.map((s) => refId("Profile", `${user._id}:${norm(s.slug)}`));
    const rows = Reward ? await Reward.find({ user: user._id, "reference.id": { $in: ids } }).select("reference.id reward createdAt").lean().catch(() => []) : [];
    const byId = Object.fromEntries(rows.map((r) => [String(r.reference?.id), r]));
    return done.map((s, i) => {
        const r = byId[String(ids[i])];
        return {
            slug: s.slug,
            name: s.name,
            kind: "profile-survey",
            status: "completed",
            startedAt: null,
            endedAt: r?.createdAt || null,
            points: Number(r?.reward) || Number(s.points) || 0,
            resumable: false,
        };
    });
}

/**
 * Surveys of the member's category split by their own participation, from the Survey and Response collections.
 * Real surveys are never profiles: they are listed here only, with how each one ended. The history also lists the
 * profile surveys the member completed (kind "profile-survey"), tagged so the member can tell them apart.
 */
export async function surveysFor(user, profile = null) {
    const Survey = mongoose.model("Survey");
    const Response = mongoose.model("Response");
    const Answer = mongoose.model("Answer");
    const now = new Date();
    const [surveys, responses, cards] = await Promise.all([
        // every spelling of the member's segment: surveys made on the admin site can say "caregiver" for a "care giver"
        // member, and an exact match left Available empty for the whole segment
        Survey.find({ category: await categoryCondition(Survey, user.origin, user.category), origin: user.origin, isActive: { $ne: false }, isDeleted: { $ne: true } })
            .select("slug name summary icon points loi status active filters source link createdAt launchedAt").lean(),
        Response.find({ user: user._id, isDeleted: { $ne: true } }).select("survey status timeline points updatedAt createdAt").sort({ updatedAt: -1 }).lean(),
        // partner surveys sent by MADP, with the member's own link (admin/partnerSurveys.js)
        openCards(user.origin, user._id, now),
    ]);
    const research = surveys.filter((s) => !NOT_RESEARCH.has(s.slug));
    const bySlug = Object.fromEntries(research.map((s) => [s.slug, s]));
    const filterQs = [...new Set(research.flatMap((s) => Object.keys(s.filters || {})))];
    const answerRows = filterQs.length ? await Answer.find({ user: String(user._id), question: { $in: filterQs } }).select("+answer question").lean() : [];
    const answers = Object.fromEntries(answerRows.map((r) => [r.question, [].concat(r.answer ?? [])]));
    // an invitation is not a participation yet: the survey stays Available until the member starts it
    const taking = responses.filter((r) => norm(r.status) !== "invited");
    const taken = new Set(taking.map((r) => r.survey?.slug));
    const open = (s) => norm(s.status) === "active" && (!s.active?.from || new Date(s.active.from) <= now) && (!s.active?.to || new Date(s.active.to) >= now);
    // when this member could first take it: it went live, its window opened or they were invited, whichever came last
    const invitedAt = new Map(responses.filter((r) => norm(r.status) === "invited").map((r) => [r.survey?.slug, r.createdAt]));
    const newAt = (s) => [s.launchedAt || s.createdAt, s.active?.from, invitedAt.get(s.slug)].filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0] || null;
    const card = (s) => ({ slug: s.slug, name: s.name, summary: s.summary || "", points: s.points || 0, minutes: s.loi || null, source: s.source, launchedAt: s.active?.from || s.createdAt || null, newAt: newAt(s) });

    // an invited member was picked for the survey, so its filters are not asked again
    const invited = new Set(responses.filter((r) => norm(r.status) === "invited").map((r) => r.survey?.slug));
    const partnerCard = (c) => ({ slug: c.slug, name: c.name, summary: "", points: c.points || 0, minutes: c.minutes || null, source: "external", launchedAt: c.createdAt, newAt: c.createdAt });
    const available = [
        ...cards.filter((c) => c.status === "open").map(partnerCard),
        ...research.filter((s) => open(s) && !taken.has(s.slug) && (invited.has(s.slug) || qualifies(s.filters, answers))).map(card),
    ];
    const started = cards.filter((c) => c.status === "started").map((c) => ({
        slug: c.slug, kind: "survey", name: c.name, status: "in-progress", startedAt: c.startedAt, endedAt: null, points: 0, resumable: true,
    }));
    const history = [...started, ...taking
        .filter((r) => !NOT_RESEARCH.has(r.survey?.slug))
        .map((r) => ({
            slug: r.survey?.slug,
            kind: "survey",
            name: bySlug[r.survey?.slug]?.name || r.survey?.name || r.survey?.slug,
            status: { dropout: "in-progress", complete: "completed", terminate: "not-qualified", overquota: "quota-full" }[norm(r.status)] || norm(r.status),
            startedAt: r.timeline?.start || r.createdAt,
            endedAt: r.timeline?.end || null,
            points: norm(r.status) === "complete" ? r.points || 0 : 0,
            resumable: norm(r.status) === "dropout" && Boolean(bySlug[r.survey?.slug] && open(bySlug[r.survey?.slug])),
        }))];
    const count = (st) => history.filter((h) => h.status === st).length;
    const profileSurveys = await profileSurveysDone(user, profile || (await profileStatus(user).catch(() => null)));
    // newest first; a survey that is still running has no end date and sorts by its start
    const when = (h) => new Date(h.endedAt || h.startedAt || 0).getTime();
    const all = [...history, ...profileSurveys].sort((a, b) => when(b) - when(a));
    return {
        available,
        inProgress: history.filter((h) => h.status === "in-progress"),
        completed: history.filter((h) => h.status === "completed"),
        history: all.slice(0, 50),
        counts: {
            profileSurveys: profileSurveys.length,
            available: available.length,
            inProgress: count("in-progress"),
            completed: count("completed"),
            notQualified: count("not-qualified") + count("quota-full"),
            participated: history.length,
        },
        pointsEarned: history.reduce((a, h) => a + h.points, 0),
    };
}

/** Notifications built from the member's real state (there is no stored notification feed in the API). */
function notificationsFor({ journey, profile, surveys }) {
    const list = [];
    if (journey.consent?.status === "outdated") list.push({ kind: "consent", level: "action", text: "The panel terms were updated. Please review and sign the new version.", action: "consent" });
    if (surveys.counts.available) list.push({ kind: "surveys", level: "info", text: `${surveys.counts.available} survey${surveys.counts.available === 1 ? " is" : "s are"} available for your profile.`, action: "surveys" });
    if (surveys.inProgress.some((s) => s.resumable)) list.push({ kind: "resume", level: "info", text: "You have a survey in progress. You can pick up where you left off.", action: "surveys" });
    const next = profile.sections.find((s) => s.status !== "complete" && !s.locked);
    if (next) list.push({ kind: "profile", level: "action", text: `Complete your ${next.name} to be matched with more studies.`, action: "profile", section: next.slug });
    if (journey.consent?.status === "valid" && journey.consent.signedAt) list.push({ kind: "consent-ok", level: "done", text: "Your consent has been recorded.", at: journey.consent.signedAt });
    return list;
}

export async function dashboardFor(user) {
    const segment = segmentFor(user.category);
    const profile = await profileStatus(user);
    const [journey, surveys, consent, highlights] = await Promise.all([
        journeyFor(user),
        surveysFor(user, profile),
        latestConsent(user._id),
        highlightsFor(user, segmentFor(user.category)?.id),
    ]);
    const home = (user.address || []).find((a) => a.tag === "home") || user.address?.[0] || {};
    const nextSection = profile.sections.find((s) => s.status !== "complete" && !s.locked) || null;
    return {
        segment: segment?.id || "",
        member: {
            firstName: user.name?.first || "",
            middleName: user.name?.middle || "", // #103: wherever the first and last name are returned
            lastName: user.name?.last || "",
            memberId: user.respondentID || String(user._id).slice(-8).toUpperCase(),
            joinedAt: user.createdAt,
            country: home.country || "",
            city: home.city || "",
            qualityScore: user.qualityScore ?? null,
            picture: user.profilePicture || null,
        },
        journey,
        profile: { ...profile, next: nextSection },
        highlights,
        surveys,
        consent: consent
            ? { action: consent.action, consentId: consent.consentId, version: consent.termsVersion, at: consent.acceptedAt, approvals: consent.approvals || null, current: journey.consent?.currentVersion }
            : { action: null, current: journey.consent?.currentVersion },
        notifications: notificationsFor({ journey, profile, surveys }),
        generatedAt: new Date(),
    };
}
