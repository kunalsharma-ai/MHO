#!/usr/bin/env node
// Mail check: sends ONE test email the way sign-up does, and says which step fails.
//
//   docker compose exec backend node scripts/mail-check.mjs you@example.com www.myhealthopinions.com
//
//   argument 1  where to send the test mail (use your own address)
//   argument 2  the site the member signed up on, exactly as in the address bar (www. or not), default
//               www.myhealthopinions.com. The email service picks its SMTP settings by this name
//               (services/email/config/<site>.json), so www.myhealthopinions.com and myhealthopinions.com
//               need their own file each.
//
// The same two services as every member mail (events/user.js, lib/mail.js):
//   1. email-template  MAILER_TEMPLATE_URL, default http://api-email-template:8080  (renders Project/mailer/*.liquid)
//   2. email           EMAIL_SERVICE_URL,   default http://email:3000                (sends with the site's SMTP)
// Nothing secret is printed.
import { getMailer, sendMail } from "../utils/index.js";

const to = process.argv[2];
const site = (process.argv[3] || "www.myhealthopinions.com").replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    console.log("Usage: node scripts/mail-check.mjs you@example.com [www.myhealthopinions.com]");
    process.exit(2);
}
const short = (v) => (typeof v === "string" ? v : JSON.stringify(v ?? "")).replace(/\s+/g, " ").slice(0, 300);
const fail = (step, why, fix) => {
    console.log(`\n✖ ${step} failed: ${why}`);
    if (fix) console.log(`  What to do: ${fix}`);
    process.exit(1);
};

console.log(`Mail check for ${site} → ${to}`);

// 1. render the sign-up mail
let html = "";
try {
    const r = await getMailer("register", "respondent", {
        user: { _id: "000000000000000000000000", mail: to, origin: site, name: { first: "Test" } },
        otp: { code: "TEST-ONLY" },
    }, { origin: site });
    const body = r?.data;
    html = typeof body === "string" ? body : body?.html || body?.data || "";
    if (r.status < 200 || r.status >= 300 || !html || typeof html !== "string") {
        fail("1. email-template", `answered HTTP ${r.status}: ${short(body)}`, "check `docker compose logs email-template` and that Project/mailer/register/respondent.liquid exists on the server.");
    }
    console.log(`✔ 1. email-template rendered the sign-up mail (${html.length} characters)`);
} catch (error) {
    fail("1. email-template", `${error.code || ""} ${error.message}`, "the template service is not reachable from the backend: `docker compose up -d email-template` and check it is on the mho network with the alias api-email-template.");
}

// 2. send it
try {
    const r = await sendMail({ origin: site, "content-type": "application/json" }, to, "MyHealthOpinions mail check", html);
    const body = r?.data || {};
    if (r.status === 405) {
        fail("2. email", `no SMTP settings for ${site}`, `put the SMTP settings in services/email/config/${site}.json on the server (the file in git is empty), then \`docker compose restart email\`. For www and non-www you need both files, or: ln -sf myhealthopinions.com.json services/email/config/www.myhealthopinions.com.json`);
    }
    if (body.message !== "message sent") {
        fail("2. email", `HTTP ${r.status}: ${short(body.error || body.message || body)}`, "the SMTP server refused the mail. `docker compose logs email | grep SMTP` shows the start-up login check per site (wrong password, port blocked, sender not allowed).");
    }
    console.log(`✔ 2. email sent it: ${short(body.data?.response || "accepted")}`);
    console.log(`\nAll good. If ${to} still gets nothing, look in spam, and check the SMTP account's "sent" folder.`);
    process.exit(0);
} catch (error) {
    fail("2. email", `${error.code || ""} ${error.message}`, "the email service is not reachable from the backend: `docker compose up -d email` (it must be on the mho network).");
}
