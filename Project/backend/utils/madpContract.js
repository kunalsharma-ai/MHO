// MADP Panel API Contract discovery (docs/PANEL_API_CONTRACT.md in kunalsharma-ai/MADP).
// GET /api/v1/contract tells MADP which contract version this backend speaks and which capabilities it serves, so
// MADP only calls those. It holds no personal data. Admin or integrated-app token only, like the changes feeds.
export const CONTRACT = "madp-panel-api";
export const CONTRACT_VERSION = "1.5.0";

// What this backend serves for every tenant (routes/api/Question.js, Option.js, Profile.js, User.js, Changes.js).
// Plus the super admin console's members, question bank, profiles, segments and audiences, surveys, points, quality
// and referrals, ticket desk and Teen Panel (app/admin/routes.js, token sign-in; MADP issue #134). Other admin.*
// features are not served here, so MADP shows "MHO does not offer <feature>" instead of calling them.
export const CAPABILITIES = [
    "contract.discovery",
    "questions.read",
    "options.read",
    "questionnaires.read",
    "members.read",
    "answers.read",
    "changes.members",
    "changes.answers",
    "changes.deletions",
    "changes.rewards",
    "changes.responses",
    // MADP super admin console (app/admin/routes.js)
    "admin.members",
    "admin.question_bank",
    "admin.profiles",
    "admin.segments",
    "admin.audiences",
    "admin.surveys",
    "admin.points",
    "admin.quality",
    "admin.tickets",
    "admin.teens",
    "admin.experts",
    "admin.help",
    "admin.content",
    "admin.rewards",
    "admin.draws",
    "admin.offers",
    "admin.engagement",
    "admin.data_requests",
    // the token MADP calls with: lifetime and renew (app/admin/token.js)
    "admin.token",
    // MyHealthOpinions answers are health data (special category) on every tenant of this backend
    "special_category"
];

/** The discovery answer for one tenant (the request's Host, as everywhere else on this backend). */
export function discoveryFor(origin, env = process.env) {
    const host = String(origin || "").toLowerCase();
    return {
        contract: CONTRACT,
        version: CONTRACT_VERSION,
        implementation: { name: "mho-backend", version: env.GIT_SHA || "unknown" },
        brands: [{ origin: host, name: "MyHealthOpinions" }],
        capabilities: [...CAPABILITIES],
        limits: { maxPageSize: 500 }
    };
}
