// GET /api/v1/geo/country - the visitor's country, for pre-filling the country and phone code on the sign-up, log-in,
// contact and survey forms. Public, no sign-in.
//
// The forms ask /api/v1/get-country first: the gateway sends that to a separate security service
// (security-get-country:8080) that is not part of this repository's compose file. Where it is not running the gateway
// answers 502 and the country stayed empty ("IP country not fetched", 2026-12-07). This route is the fallback:
//   1. a country header set by a CDN or proxy in front of the site (Cloudflare, CloudFront, ...), when there is one
//   2. otherwise a look-up of the visitor's address (utils/clientIp.js) with a public IP-to-country service,
//      MHO_GEO_LOOKUP (a URL with {ip} in it; "off" turns it off), default https://ipwho.is/{ip}
// Answers kept for 6 hours per address. Private and local addresses are never looked up.
// Answer: { status, message, data: [{ country: "IN", source }] }; country is "" when it cannot be found.
import express from "express";
import net from "net";
import { clientIp } from "../../../utils/clientIp.js";

const router = express.Router();
const HEADERS = ["cf-ipcountry", "cloudfront-viewer-country", "x-vercel-ip-country", "x-appengine-country", "x-country-code", "x-geo-country"];
const ISO2 = /^[A-Z]{2}$/;
const TTL = 6 * 3600 * 1000;
const cache = new Map();
const LOOKUP = String(process.env.MHO_GEO_LOOKUP ?? "https://ipwho.is/{ip}").trim();

const block = new net.BlockList();
for (const [a, b, t] of [["10.0.0.0", 8, "ipv4"], ["172.16.0.0", 12, "ipv4"], ["192.168.0.0", 16, "ipv4"], ["127.0.0.0", 8, "ipv4"], ["169.254.0.0", 16, "ipv4"], ["100.64.0.0", 10, "ipv4"], ["0.0.0.0", 8, "ipv4"], ["::1", 128, "ipv6"], ["fc00::", 7, "ipv6"], ["fe80::", 10, "ipv6"]]) block.addSubnet(a, b, t);
export const isPublicIp = (ip) => {
    const v = net.isIP(ip);
    return v !== 0 && !block.check(ip, v === 4 ? "ipv4" : "ipv6");
};

/** The country code a lookup service answered, upper case, or "". Reads the usual field names. */
export function countryOf(json) {
    const raw = json?.country_code ?? json?.countryCode ?? json?.country ?? "";
    const c = String(raw || "").trim().toUpperCase();
    return ISO2.test(c) && c !== "XX" ? c : "";
}

async function lookup(ip, fetcher = fetch) {
    if (!LOOKUP || /^off$/i.test(LOOKUP) || !isPublicIp(ip)) return "";
    const hit = cache.get(ip);
    if (hit && hit.at > Date.now() - TTL) return hit.country;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    let country = "";
    try {
        const res = await fetcher(LOOKUP.replace("{ip}", encodeURIComponent(ip)), { signal: ctrl.signal, headers: { accept: "application/json" } });
        if (res.ok) country = countryOf(await res.json());
    } catch { /* service down or slow: no country */ } finally {
        clearTimeout(timer);
    }
    if (cache.size > 5000) cache.clear();
    cache.set(ip, { at: Date.now(), country });
    return country;
}

export async function countryForRequest(req, fetcher) {
    for (const h of HEADERS) {
        const c = String(req.headers[h] || "").trim().toUpperCase();
        if (ISO2.test(c) && c !== "XX" && c !== "T1") return { country: c, source: "header" };
    }
    const country = await lookup(clientIp(req), fetcher);
    return { country, source: country ? "lookup" : "" };
}

router.get("/country", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
        const found = await countryForRequest(req);
        res.json({ status: "success", message: "", data: [found] });
    } catch (e) {
        res.json({ status: "success", message: "", data: [{ country: "", source: "" }] });
    }
});

export default router;
