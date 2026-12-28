// The profile questions of a member under 18, as the teen and their parent see them on the Family page: only the
// questions the bank tags for teens, follow-ups once their parent question is answered, each with its answer and who gave
// it. Used by GET /api/v1/guardian/questionnaire/:who and by the "please finish your profile" pop-up.
import { Profile, Question, Option } from "../model/index.js";
import { minorQuestions, answersWithAuthors } from "./guardian.js";

const TYPES = { radio: "single", select: "single", checkbox: "multi", multiselect: "multi", text: "text", email: "email", phone: "tel", number: "number", date: "date" };
const filled = (v) => v != null && [].concat(v).some((x) => String(x ?? "").trim() !== "");
const valuesOf = (v) => [].concat(v ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);

/** [{ name, slug, questions: [...] }] for `subject` (the teen) as `viewerId` sees it. */
export async function teenQuestionnaire(subject, viewerId, origin) {
    const allowed = await minorQuestions(origin);
    const docs = await Profile.find({ origin, category: "patient", isDeleted: { $ne: true }, isActive: { $ne: false } }).sort({ _id: 1 }).lean();
    const seenProfile = new Set();
    const seenQuestion = new Set();
    const profiles = [];
    for (const p of docs) {
        const key = String(p.name || "").trim().toLowerCase();
        if (!key || seenProfile.has(key) || /not in use/.test(key)) continue;
        seenProfile.add(key);
        const names = (p.pages || []).flatMap((pg) => (Array.isArray(pg) ? pg.slice(1) : [])).filter((n) => allowed.has(n) && !seenQuestion.has(n));
        names.forEach((n) => seenQuestion.add(n));
        if (names.length) profiles.push({ name: p.name, slug: p.slug, names });
    }
    const all = [...seenQuestion];
    const questions = await Question.find({ origin, name: { $in: all }, isDeleted: { $ne: true } }).lean();
    const qBy = new Map(questions.map((q) => [q.name, q]));
    const parents = [...new Set(questions.map((q) => q.parent).filter(Boolean))];
    const answers = await answersWithAuthors(subject, [...new Set([...all, ...parents, ...all.map((n) => `${n}_specify`)])], viewerId, origin);
    const parentValues = [...new Set(parents.flatMap((p) => [].concat(answers[p]?.value ?? []).map(String)))];
    const choice = questions.filter((q) => ["single", "multi"].includes(TYPES[q.type])).map((q) => q.name);
    const options = choice.length
        ? await Option.find({
            origin, question: { $in: choice }, isDeleted: { $ne: true }, isActive: { $ne: false },
            $or: [{ parentValue: { $exists: false } }, { parentValue: { $size: 0 } }, { parentValue: "-" }, { parentValue: { $in: parentValues } }],
        }).select("question label value parentValue").sort({ _id: 1 }).lean()
        : [];
    const optBy = new Map();
    for (const o of options) (optBy.get(o.question) || optBy.set(o.question, []).get(o.question)).push(o);

    return profiles.map((p) => ({
        name: p.name,
        slug: p.slug,
        questions: p.names.map((n) => {
            const q = qBy.get(n);
            if (!q) return null;
            const type = TYPES[q.type] || "text";
            const parentAns = q.parent ? valuesOf(answers[q.parent]?.value) : null;
            let opts = null;
            if (type === "single" || type === "multi") {
                opts = (optBy.get(n) || [])
                    .filter((o) => {
                        const pv = [].concat(o.parentValue ?? []).map((v) => String(v).trim().toLowerCase()).filter((v) => v && v !== "-");
                        return !pv.length || (parentAns && pv.some((v) => parentAns.includes(v)));
                    })
                    .map((o) => ({ label: o.label, value: o.value }));
            }
            // a follow-up shows once its parent question is answered (and, for a choice, has options for that answer)
            const visible = !q.parent || (parentAns.length > 0 && (opts === null || opts.length > 0));
            if (!visible) return null;
            const a = answers[n] || null;
            return {
                name: n,
                label: q.label,
                type,
                options: opts,
                answer: a ? { value: a.value, by: a.by, mine: a.mine, at: a.at } : null,
                editable: a ? a.editable : true,
                required: q.isRequired !== false,
            };
        }).filter(Boolean),
    })).filter((p) => p.questions.length);
}
