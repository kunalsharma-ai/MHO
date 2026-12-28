import mongoose from "mongoose";
import { segmentFor } from "./segments.js";
import { isPrimary, defaultProfilePoints } from "./primary.js";
// What each profile questionnaire actually asks (generated from the section packages by
// sections/tools/export-completion-rules.mjs): questions moved between profiles, duplicates no longer asked,
// follow-ups that open on a specific answer, optional questions. Without it a finished profile never reaches 100%.
import SECTION_RULES from "./sectionRules.json" with { type: "json" };

const filled = (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && (v.length === 0 || v.every((x) => x === "" || x === null)));

/**
 * Profile completion of one member, computed from the profiles and questions in the database (the same rules as
 * controller/Profile.js status(): a follow-up question only counts when its parent answer triggers it), but only
 * for the profiles of the member's own category. Returns sections in database order with real counts.
 * The section packages' own rules (sectionRules.json) decide which questions each profile asks, so the count
 * matches what the member sees in the questionnaire.
 */
export async function profileStatus(user) {
    const Profile = mongoose.model("Profile");
    const Question = mongoose.model("Question");
    const Option = mongoose.model("Option");
    const Answer = mongoose.model("Answer");
    const Validation = mongoose.models.Validation || null;
    const base = { isActive: { $ne: false }, isDeleted: { $ne: true }, origin: user.origin };
    let profiles = await Profile.find({ ...base, category: String(user.category).toLowerCase() }).sort({ sortOrder: 1, _id: 1 }).lean();
    if (!profiles.length) {
        const seg = segmentFor(user.category);
        if (seg) profiles = await Profile.find({ ...base, category: seg.category }).sort({ sortOrder: 1, _id: 1 }).lean();
    }
    profiles = profiles.filter((p) => !/not in use/i.test(p.name || ""));
    // The profile collection holds older copies of some sections (same name, no slug). Count each section once,
    // preferring the copy that has a slug.
    const byName = new Map();
    for (const p of [...profiles].sort((x, y) => Number(!x.slug) - Number(!y.slug))) {
        const key = String(p.name || p.slug || "").trim().toLowerCase();
        if (!byName.has(key)) byName.set(key, p);
    }
    profiles = profiles.filter((p) => byName.get(String(p.name || p.slug || "").trim().toLowerCase()) === p);
    if (!profiles.length) return { overall: 0, sections: [], completed: 0, total: 0, configured: false };

    const rulesKey = String(profiles[0]?.category || user.category || "").replace(/\s+/g, " ").trim().toLowerCase();
    const R = SECTION_RULES[rulesKey] || { profiles: {}, rules: {}, optional: [] };
    // profiles only the section package has (HCP "Additional Details"), so the count and points match what the
    // member sees in the questionnaire (#83). A database profile with the same name or slug wins.
    const seenKey = new Set(profiles.flatMap((p) => [p.slug, p.name].filter(Boolean).map((k) => String(k).trim().toLowerCase())));
    for (const x of R.extra || []) {
        if (seenKey.has(x.slug) || seenKey.has(String(x.name).toLowerCase())) continue;
        profiles.push({ slug: x.slug, name: x.name, pages: [[x.name, ...x.questions]], category: profiles[0].category, primary: false, extra: true });
    }
    const optional = new Set(R.optional || []);
    const namesOf = (p) => {
        const raw = [...new Set((p.pages || []).flatMap((page) => (Array.isArray(page) ? page.slice(1) : [])))];
        const edit = R.profiles?.[String(p.name || "").replace(/\s+/g, " ").trim().toLowerCase()];
        if (!edit) return raw;
        const removed = new Set(edit.remove || []);
        return [...new Set([...raw.filter((n) => !removed.has(n)), ...(edit.add || [])])];
    };
    const own = [...new Set(profiles.flatMap(namesOf))];
    const all = [...new Set([...own, ...own.map((n) => R.rules?.[n]?.p).filter(Boolean)])];
    const [questions, options, validations, answers] = await Promise.all([
        Question.find({ name: { $in: all } }).select("name parent label isRequired").lean(),
        Option.find({ question: { $in: all } }).select("question parentValue").lean(),
        Validation ? Validation.find({ question: { $in: all } }).select("question parentValue").lean() : [],
        Answer.find({ user: String(user._id), question: { $in: all } }).select("+answer question").lean(),
    ]);
    const qBy = Object.fromEntries(questions.map((q) => [q.name, q]));
    const triggers = {};
    [...options, ...validations].forEach((d) => {
        [].concat(d.parentValue ?? []).forEach((v) => {
            if (v && v !== "-") (triggers[d.question] ||= new Set()).add(String(v).toLowerCase());
        });
    });
    const ans = Object.fromEntries(answers.map((a) => [a.question, a.answer]));
    // fields kept on the user record count as answered
    const home = (user.address || []).find((a) => a.tag === "home") || user.address?.[0] || {};
    Object.assign(ans, {
        fullname: [user.name?.first, user.name?.middle, user.name?.last].filter(Boolean).join(" "),
        mail: user.mail,
        dob: user.dob ? String(user.dob) : "",
        gender: ans.gender ?? user.gender ?? "",
        country: ans.country ?? home.country ?? "",
        state: ans.state ?? home.state ?? "",
        city: ans.city ?? home.city ?? "",
        zipcode: ans.zipcode ?? (user.postalCodeApplicable === false ? "n/a" : home.zipcode ?? ""),
    });
    const values = (v) => [].concat(v ?? []).filter((x) => x !== "" && x !== null && x !== undefined).map((x) => String(x).toLowerCase());
    const memo = {};
    const applies = (name, seen = new Set()) => {
        if (name in memo) return memo[name];
        const rule = R.rules?.[name];
        if (rule === "always") return (memo[name] = true);
        // gates: extra answers the questionnaire checks before it asks the question (#85), e.g. the lens brand only
        // for contact lens wearers. Each gate's question must apply and its answer match "in" (or not match "notIn").
        if (rule?.g) {
            if (seen.has(name)) return (memo[name] = false);
            seen.add(name);
            const open = rule.g.every((g) => {
                if (!applies(g.p, seen) || !filled(ans[g.p])) return false;
                const got = values(ans[g.p]);
                if (g.in) return got.some((v) => g.in.includes(v));
                if (g.notIn) return !got.some((v) => g.notIn.includes(v));
                return true;
            });
            if (!open) return (memo[name] = false);
            seen.delete(name);
            if (!rule.p) return (memo[name] = true);
        }
        if (rule && rule.p) {
            if (seen.has(name)) return (memo[name] = false);
            seen.add(name);
            // "loose": the parent is asked in another profile; until it is answered every option shows
            if (rule.loose && !filled(ans[rule.p])) return (memo[name] = true);
            if (!applies(rule.p, seen) || !filled(ans[rule.p])) return (memo[name] = false);
            return (memo[name] = rule.v === "*" || values(ans[rule.p]).some((v) => rule.v.includes(v)));
        }
        const q = qBy[name];
        if (!q) return (memo[name] = ["fullname", "mail", "dob", "country", "state", "city", "zipcode", "gender"].includes(name));
        if (!q.parent) return (memo[name] = true);
        if (seen.has(name)) return (memo[name] = false);
        seen.add(name);
        if (!applies(q.parent, seen)) return (memo[name] = false);
        if (!filled(ans[q.parent])) return (memo[name] = false);
        const t = triggers[name];
        // a multiple-choice parent opens the follow-up when ANY picked answer triggers it
        return (memo[name] = !t || t.size === 0 || values(ans[q.parent]).some((v) => t.has(v)));
    };
    // Optional questions never hold a profile back (#74): a profile is complete once every required question that
    // applies is answered. Optional = listed by the section package (sectionRules.json) or isRequired: false in the bank.
    // An optional question counts in the totals only when the member answered it.
    const isOptional = (n) => optional.has(n) || qBy[n]?.isRequired === false;
    const done = (n) => filled(ans[n]);

    // the question that decides whether a follow-up is asked (section rule first, then the bank)
    const gateOf = (n) => (R.rules?.[n] && R.rules[n] !== "always" ? R.rules[n].p : R.rules?.[n] === "always" ? null : qBy[n]?.parent || null);
    const sections = profiles.map((p) => {
        const all = namesOf(p);
        const asked = all.filter((n) => applies(n));
        // a profile made only of optional questions (e.g. social media links) is complete once any one is answered,
        // so it can't pay points while left empty
        const onlyOptional = asked.length > 0 && asked.every(isOptional);
        const names = onlyOptional ? asked : asked.filter((n) => !isOptional(n) || done(n));
        const answered = names.filter(done).length;
        const total = onlyOptional ? (answered ? answered : names.length) : names.length;
        // nothing applies YET because an earlier answer (e.g. the caregiving role) is still missing: keep the
        // section in the list as not started, so the number of profiles does not change as the member answers.
        // Only a deciding question that is itself asked counts: one hidden by another answer will never be answered.
        const waiting = total === 0 && all.some((n) => { const g = gateOf(n); return g && applies(g) && !filled(ans[g]); });
        // nothing in it applies to this member at all (e.g. the paid-carer questions for an unpaid family carer):
        // complete, like the questionnaire shows it once its questions are answered (#85), and no points for it
        const notApplicable = total === 0 && !waiting;
        const percent = notApplicable ? 100 : total ? Math.round((answered / total) * 100) : 0;
        return {
            slug: p.slug || p.name,
            name: p.name,
            answered,
            total,
            percent,
            // primary profiles come first; the others open together once every primary profile is complete
            primary: isPrimary(p),
            // points the member is credited when the section is complete (lib/points.js); 50 (HCP 70) unless the admin set others
            points: notApplicable ? 0 : Number(p.points) > 0 ? Number(p.points) : defaultProfilePoints(p.category || user.category),
            status: notApplicable || (total && answered === total) ? "complete" : answered > 0 ? "in-progress" : "not-started",
            ...(notApplicable ? { notApplicable: true } : {}),
            ...(onlyOptional ? { optionalOnly: true } : {}), // the pop-up (member/profilePrompt.js) never asks for these
            missing: names.filter((n) => !done(n)).slice(0, 5).map((n) => qBy[n]?.label || n),
            empty: all.length === 0,
        };
    // a profile without any questions is not shown by the questionnaires either
    }).filter((s) => !s.empty).map(({ empty, ...s }) => s);
    const primaryDone = sections.filter((s) => s.primary).every((s) => s.status === "complete");
    for (const s of sections) s.locked = !s.primary && !primaryDone && s.status !== "complete";
    const totalQ = sections.reduce((a, s) => a + s.total, 0);
    const doneQ = sections.reduce((a, s) => a + s.answered, 0);
    return {
        configured: true,
        overall: totalQ ? Math.round((doneQ / totalQ) * 100) : 0,
        completed: sections.filter((s) => s.status === "complete").length,
        total: sections.length,
        // every primary profile is complete, so all other profiles are open
        primaryDone,
        sections,
        state: doneQ === 0 ? "not-started" : doneQ === totalQ ? "complete" : "in-progress",
    };
}

/** Plain-language answers to a few segment questions, for the dashboard's "about you" panel (labels from the DB). */
export const HIGHLIGHTS = {
    hcp: ["doc-expertise", "doc-specialization", "doc-joblevel", "doc-employment-status", "sector", "facility-type"],
    caregiver: ["caregiving-situation", "primary-care-recipient", "cg-describe", "cg-professional-experience"],
    patient: ["health-status", "primary-health-condition", "first-diagnosed-timing", "manages-treatment"],
};

export async function highlightsFor(user, segmentId) {
    const names = HIGHLIGHTS[segmentId] || [];
    if (!names.length) return [];
    const Question = mongoose.model("Question");
    const Option = mongoose.model("Option");
    const Answer = mongoose.model("Answer");
    const [qs, answers] = await Promise.all([
        Question.find({ name: { $in: names } }).select("name label").lean(),
        Answer.find({ user: String(user._id), question: { $in: names } }).select("+answer question").lean(),
    ]);
    const values = answers.flatMap((a) => [].concat(a.answer || []));
    const opts = values.length ? await Option.find({ question: { $in: names }, value: { $in: values } }).select("question value label").lean() : [];
    const labelOf = (q, v) => opts.find((o) => o.question === q && String(o.value) === String(v))?.label || v;
    const byQ = Object.fromEntries(answers.map((a) => [a.question, [].concat(a.answer || []).filter(Boolean)]));
    return names.map((n) => ({
        question: n,
        label: qs.find((q) => q.name === n)?.label || n,
        value: (byQ[n] || []).map((v) => labelOf(n, v)).join(", "),
    }));
}
