// What the "please finish your profile" pop-up (profilePrompt.js) needs from this panel: how many required questions the
// member still has to answer in the profiles that are open to them, and the first of those profiles.
// Answers here are health data, so the pop-up never names a question or a profile: the words are general and `slug` is
// only used for the link.
import { profileStatus } from "../lib/profileStatus.js";
import { teenQuestionnaire } from "../lib/teenQuestionnaire.js";
import { MINOR_CATEGORY, approvedLink, isMinor } from "../lib/guardian.js";

export const DEFAULT_TEXT = {
    title: "Hi {name}, please complete your profile",
    message: "A few of your profile questions are still waiting for an answer. Please complete them so we can send you studies that suit you.",
    button: "Complete now",
};
// teens have no profiles of their own in the bank, only questions tagged for them
export const EXTRA_CATEGORIES = [MINOR_CATEGORY];

/** { left, slug, open: the slugs that can be done now } for this member, or null when they must not be asked (a teen without the parent's approval). */
export async function pendingFor(req) {
    const { user, origin } = req;
    if (isMinor(user)) {
        if (!(await approvedLink(user._id, origin))) return null;
        const empty = (a) => a == null || a.value == null || [].concat(a.value).every((x) => String(x ?? "").trim() === "");
        const open = (await teenQuestionnaire(user, user._id, origin))
            .map((p) => ({ slug: p.slug || p.name, left: p.questions.filter((q) => q.required && empty(q.answer)).length }))
            .filter((p) => p.left > 0);
        return { left: open.reduce((n, p) => n + p.left, 0), slug: open[0]?.slug || null };
    }
    const { sections } = await profileStatus(user);
    const waiting = sections.filter((s) => !s.locked && !s.optionalOnly && s.status !== "complete" && s.total > s.answered);
    return { left: waiting.reduce((n, s) => n + s.total - s.answered, 0), slug: waiting[0]?.slug || null, open: waiting.map((s) => s.slug) };
}
