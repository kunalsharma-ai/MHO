// The visitor's country from their IP address, for pre-filling the country (and the phone code) on sign-up, log-in and
// surveys. Shared copy: Project/frontend-1/src/utils/ipCountry.js (keep both the same).
//
// 1. GET /api/v1/get-country   the security service (gateway: security-get-country:8080). Not part of this repo's
//                              compose; when it is not running on a server the gateway answers 502 and nothing was filled.
// 2. GET /api/v1/geo/country   the API's own lookup (backend routes/api/Geo.js): CDN country header, else an IP lookup.
// 3. the browser's time zone   a last guess for the most common zones (Asia/Kolkata -> IN), so the field is rarely empty.
// Never throws. Resolves to { country: "IN" (upper case ISO-2, or ""), ip, source }. Kept for the browser tab session.
const KEY = "mho.ipCountry";
const ISO2 = /^[A-Za-z]{2}$/;

const ZONES = {
  "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Asia/Karachi": "PK", "Asia/Dhaka": "BD", "Asia/Kathmandu": "NP", "Asia/Colombo": "LK",
  "Asia/Dubai": "AE", "Asia/Riyadh": "SA", "Asia/Qatar": "QA", "Asia/Kuwait": "KW", "Asia/Bahrain": "BH", "Asia/Muscat": "OM",
  "Asia/Singapore": "SG", "Asia/Kuala_Lumpur": "MY", "Asia/Jakarta": "ID", "Asia/Manila": "PH", "Asia/Bangkok": "TH",
  "Asia/Ho_Chi_Minh": "VN", "Asia/Saigon": "VN", "Asia/Hong_Kong": "HK", "Asia/Shanghai": "CN", "Asia/Tokyo": "JP", "Asia/Seoul": "KR",
  "Asia/Taipei": "TW", "Asia/Jerusalem": "IL", "Asia/Tehran": "IR", "Asia/Baghdad": "IQ", "Europe/Istanbul": "TR",
  "Europe/London": "GB", "Europe/Dublin": "IE", "Europe/Paris": "FR", "Europe/Berlin": "DE", "Europe/Madrid": "ES", "Europe/Rome": "IT",
  "Europe/Amsterdam": "NL", "Europe/Brussels": "BE", "Europe/Zurich": "CH", "Europe/Vienna": "AT", "Europe/Stockholm": "SE",
  "Europe/Oslo": "NO", "Europe/Copenhagen": "DK", "Europe/Helsinki": "FI", "Europe/Warsaw": "PL", "Europe/Prague": "CZ",
  "Europe/Lisbon": "PT", "Europe/Athens": "GR", "Europe/Bucharest": "RO", "Europe/Budapest": "HU", "Europe/Kiev": "UA", "Europe/Kyiv": "UA",
  "America/New_York": "US", "America/Chicago": "US", "America/Denver": "US", "America/Phoenix": "US", "America/Los_Angeles": "US",
  "America/Anchorage": "US", "Pacific/Honolulu": "US", "America/Toronto": "CA", "America/Vancouver": "CA", "America/Edmonton": "CA",
  "America/Winnipeg": "CA", "America/Halifax": "CA", "America/Mexico_City": "MX", "America/Sao_Paulo": "BR", "America/Argentina/Buenos_Aires": "AR",
  "America/Bogota": "CO", "America/Lima": "PE", "America/Santiago": "CL", "Australia/Sydney": "AU", "Australia/Melbourne": "AU",
  "Australia/Brisbane": "AU", "Australia/Perth": "AU", "Australia/Adelaide": "AU", "Pacific/Auckland": "NZ", "Africa/Johannesburg": "ZA",
  "Africa/Lagos": "NG", "Africa/Nairobi": "KE", "Africa/Cairo": "EG", "Africa/Casablanca": "MA", "Africa/Accra": "GH",
};

const pick = (j) => {
  const raw = j?.country ?? j?.country_code ?? j?.countryCode ?? (Array.isArray(j?.data) ? j.data[0]?.country : j?.data?.country) ?? "";
  const c = String(raw || "").trim();
  return ISO2.test(c) ? c.toUpperCase() : "";
};
const ipOf = (j) => String(j?.ip ?? (Array.isArray(j?.data) ? j.data[0]?.ip : j?.data?.ip) ?? "");

async function ask(url, ms) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store", ...(ctrl ? { signal: ctrl.signal } : {}) });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    const country = pick(j);
    return country ? { country, ip: ipOf(j) } : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function zoneCountry() {
  try { return ZONES[Intl.DateTimeFormat().resolvedOptions().timeZone] || ""; } catch { return ""; }
}

let running = null;
export default function ipCountry({ base = "" } = {}) {
  if (typeof window === "undefined") return Promise.resolve({ country: "", ip: "", source: "" });
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (kept?.country && kept.source !== "timezone") return Promise.resolve(kept);
  } catch { /* storage blocked */ }
  if (running) return running;
  running = (async () => {
    let out = null;
    const a = await ask(`${base}/api/v1/get-country`, 3000);
    if (a) out = { ...a, source: "ip" };
    if (!out) { const b = await ask(`${base}/api/v1/geo/country`, 4000); if (b) out = { ...b, source: "api" }; }
    if (!out) { const z = zoneCountry(); out = { country: z, ip: "", source: z ? "timezone" : "" }; }
    try { if (out.country) sessionStorage.setItem(KEY, JSON.stringify(out)); } catch { /* storage blocked */ }
    return out;
  })().finally(() => { running = null; });
  return running;
}
