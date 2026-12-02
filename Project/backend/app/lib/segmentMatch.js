// Segment names as MADP sends them (the panel's Category names, e.g. "healthcare professional", "patient",
// "care giver", "minor patient") do not always match the spelling stored on profiles, surveys and members: banks and
// older accounts carry "Caregiver", "caregivers", "HCP", "Healthcare Professional", "professional" and so on. An exact
// match made MADP's Profiles and Surveys screens empty for every segment. Here a category is compared by segment
// (lib/segments.js segmentOf, the same rule the member site uses), and teen categories stay apart from adult ones.
import { segmentOf } from "./segments.js";

const low = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const TEEN = /minor|teen|under\s*-?\s*18/;

/** The segment a stored category belongs to: "hcp", "patient", "caregiver", "teen:patient", ... or the name itself. */
export function segmentKey(category) {
    const c = low(category);
    if (!c) return "";
    const adult = c.replace(TEEN, " ").trim();
    const seg = segmentOf(adult || c) || adult || c;
    return TEEN.test(c) ? `teen:${seg}` : seg;
}

export const sameSegment = (a, b) => Boolean(low(a)) && segmentKey(a) === segmentKey(b);

const exact = (h) => new RegExp(`^${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/**
 * A Mongo condition for `field` that matches every stored spelling of the segments in `wanted` (one name or a list)
 * on this brand. Falls back to the exact (lower-cased) names when nothing of those segments is stored yet.
 * Exact-text patterns, because the schema lower-cases plain query values, which would miss rows imported as "Caregiver".
 */
export async function categoryCondition(Model, origin, wanted, field = "category") {
    const want = (Array.isArray(wanted) ? wanted : [wanted]).map(low).filter(Boolean);
    if (!want.length) return undefined;
    const stored = (await Model.distinct(field, { origin, isDeleted: { $ne: true } })).flat().filter((c) => typeof c === "string");
    const hits = [...new Set(stored.filter((c) => want.some((w) => sameSegment(c, w))))];
    if (!hits.length) return Array.isArray(wanted) ? { $in: want } : want[0];
    return { $in: [...hits.map(exact), ...want] };
}
