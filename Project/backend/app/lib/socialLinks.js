// My Account > Social accounts (answers "social-media-<platform>"). Kunal, 2026-12-07: WhatsApp takes a phone number
// only (digits, no letters); Instagram, Facebook, LinkedIn, YouTube and X take a link to the member's profile only.
// The member area checks the same (web member/mx/pages/Account.jsx); this is the server's own check.
export const SOCIAL_HOSTS = {
    instagram: ["instagram.com", "instagr.am"],
    facebook: ["facebook.com", "fb.com", "fb.me", "m.facebook.com"],
    linkedin: ["linkedin.com", "lnkd.in"],
    youtube: ["youtube.com", "youtu.be", "m.youtube.com"],
    x: ["x.com", "twitter.com", "mobile.twitter.com"],
    twitter: ["x.com", "twitter.com", "mobile.twitter.com"],
};
const LABEL = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", youtube: "YouTube", x: "X (Twitter)", twitter: "X (Twitter)" };

/** null when the value is fine (or empty), else the message to show. platform: "whatsapp", "instagram", ... */
export function socialError(platform, value) {
    const v = String(Array.isArray(value) ? value[0] ?? "" : value ?? "").trim();
    if (!v) return null;
    if (platform === "whatsapp") {
        if (!/^\+?\d{6,15}$/.test(v.replace(/[\s-]/g, ""))) return "WhatsApp takes a phone number only: digits, with the country code (for example +919876543210).";
        return null;
    }
    const hosts = SOCIAL_HOSTS[platform];
    if (!hosts) return null;
    let u;
    try { u = new URL(v); } catch { return `Please paste the full link to your ${LABEL[platform]} profile, starting with https://`; }
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (!/^https?:$/.test(u.protocol) || !hosts.some((h) => host === h || host.endsWith(`.${h}`))) return `Please paste a link to your ${LABEL[platform]} profile (${hosts[0]}).`;
    if (u.pathname.replace(/\/+$/, "") === "") return `Please paste the link to your own ${LABEL[platform]} profile, not the home page.`;
    return null;
}

/** The first problem among the answers being saved, or null. */
export function socialAnswersError(body = {}) {
    for (const [k, v] of Object.entries(body)) {
        const m = /^social-media-([a-z]+)$/.exec(k);
        if (!m) continue;
        const e = socialError(m[1], v);
        if (e) return e;
    }
    return null;
}
