// My Account > Social accounts (answers "social-media-<platform>"). Kunal, 2026-12-07: WhatsApp takes a phone number
// (digits) or, since #105, a WhatsApp username; Instagram, Facebook, LinkedIn, YouTube and X take a link to the member's profile only.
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

// WhatsApp (#105): a phone number with the country code (digits only), or a WhatsApp username (letters, digits, dots
// and underscores, at least one letter, 3 to 35 characters; an "@" in front is fine).
export const WHATSAPP_PHONE = /^\+?\d{6,15}$/;
export const WHATSAPP_USERNAME = /^@?(?=[A-Za-z0-9._]*[A-Za-z])[A-Za-z0-9._]{3,35}$/;
export function whatsappError(value) {
    const v = String(value ?? "").trim();
    if (!v) return null;
    if (WHATSAPP_PHONE.test(v.replace(/[\s-]/g, "")) || WHATSAPP_USERNAME.test(v)) return null;
    return "Enter your WhatsApp phone number with the country code (for example +919876543210) or your WhatsApp username.";
}

/** null when the value is fine (or empty), else the message to show. platform: "whatsapp", "instagram", ... */
export function socialError(platform, value) {
    const v = String(Array.isArray(value) ? value[0] ?? "" : value ?? "").trim();
    if (!v) return null;
    if (platform === "whatsapp") return whatsappError(v);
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
