// Issue #74: a profile counts as complete when every required question is answered; skipped optional questions
// (isRequired: false in the bank, or listed as optional by the section package in lib/sectionRules.json) never hold it
// back. A profile made only of optional questions is complete once any one of them is answered.
//
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/profile-optional.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
// one person, one account (Dec 2026): every test sign-up needs its own mobile number
let phoneN = 0;
const PHONE_BASE = 9000000000 + Math.floor(Math.random() * 80000000);
const uniquePhone = () => `+91 ${PHONE_BASE + phoneN++}`;

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4000 + Math.floor(Math.random() * 900) + 50;
const HOST = `127.0.0.1:${PORT}`;
const BASE = `http://${HOST}/api/v1`;
const DB = `${process.env.MONGO_URL || "mongodb://127.0.0.1:27017"}/mho_optional_${Date.now()}`;
const API_DIR = process.env.API_DIR || path.resolve(here, "..");
let server;
let db;

async function call(method, url, body, token) {
    const res = await fetch(`${BASE}${url}`, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, body: json };
}
const captcha = async () => {
    const r = await call("GET", "/account/captcha");
    return { id: r.body.data.id, answer: r.body.data.testAnswer };
};
const outbox = async (to) => (await call("GET", `/account/__test/outbox?to=${encodeURIComponent(to)}`)).body.data;
let n = 0;
const email = (tag) => `${tag}.${Date.now()}.${n++}@example.com`;
const PASSWORD = "Sunrise-Clinic-42";
async function member(over = {}) {
    const p = { firstName: "Asha", dob: "1990-04-12", email: email("asha"), phone: uniquePhone(), phoneCountry: "IN", country: "IN", state: "DL", city: "New Delhi", postalCode: "110001", segment: "patient", ...over };
    const r = await call("POST", "/account/register", { ...p, captcha: await captcha() });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mail = (await outbox(p.email)).find((m) => m.template === "respondent");
    const s = await call("POST", "/account/set-password", { user: mail.data.user._id, code: mail.data.otp.code, password: PASSWORD, confirmPassword: PASSWORD });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const l = await call("POST", "/account/login", { email: p.email, password: PASSWORD, captcha: await captcha() });
    assert.equal(l.status, 200, JSON.stringify(l.body));
    return { p, token: l.body.token, id: mail.data.user._id };
}
const points = async (token) => {
    const r = await call("GET", "/me/points", null, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data;
};

before(async () => {
    db = (await mongoose.createConnection(DB).asPromise()).db;
    const meta = { origin: HOST, isActive: true, isDeleted: false };
    // "basic": one required question, one optional in the bank, one optional per the patient package (website).
    // "links": only optional questions (social media, optional per the patient package).
    await db.collection("Profile").insertMany([
        { name: "basic", slug: "basic", category: "patient", pages: [["Page 1", "fav-colour", "nickname", "website"]], ...meta },
        { name: "links", slug: "links", category: "patient", pages: [["Page 1", "social-media-x", "social-media-linkedin"]], ...meta },
    ]);
    await db.collection("Question").insertMany([
        { name: "fav-colour", label: "Favourite colour", type: "text", ...meta },
        { name: "nickname", label: "Nickname", type: "text", isRequired: false, ...meta },
        { name: "website", label: "Website", type: "url", ...meta },
        { name: "social-media-x", label: "X", type: "url", ...meta },
        { name: "social-media-linkedin", label: "LinkedIn", type: "url", ...meta },
    ]);
    await db.collection("Category").insertMany([{ name: "patient", age: { min: 18, max: 110 }, terms: [], ...meta }]);
    server = spawn(process.execPath, ["app/server.js"], {
        cwd: API_DIR,
        env: { ...process.env, NODE_ENV: "test", MAIL_MX_CHECK: "false", JWT_SECRET: "points-test-secret", mongodb: DB, port: String(PORT), MHO_RATE_LIMIT_SCALE: "20" },
        stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    for (let i = 0; i < 100; i++) {
        try { if ((await fetch(`${BASE}/account/location/countries`)).ok) return; } catch {}
        await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`API did not start:\n${log}`);
});
after(async () => {
    server?.kill();
    await db?.dropDatabase();
    await mongoose.disconnect();
    process.exit(0);
});


const statusOf = async (token) => {
    const r = await call("POST", "/me/points/sync", {}, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const p = await points(token);
    return Object.fromEntries((p.profiles || []).map((x) => [x.slug || x.name, x]));
};

test("required questions answered, optional ones skipped: the profile is complete and paid", async () => {
    const { token } = await member();
    const before = await statusOf(token);
    assert.equal(before.basic, undefined, "nothing answered yet");
    const r = await call("PATCH", "/me/answer", { "fav-colour": "Teal" }, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await statusOf(token);
    assert.ok(after.basic, `basic should be complete: ${JSON.stringify(after)}`);
    assert.equal((await points(token)).bySource.profile, 50);
});

test("a profile of optional questions only is not complete while empty, and is once one is answered", async () => {
    const { token } = await member();
    await call("PATCH", "/me/answer", { "fav-colour": "Teal" }, token);
    let s = await statusOf(token);
    assert.equal(s.links, undefined, "an empty optional-only profile pays nothing");
    const r = await call("PATCH", "/me/answer", { "social-media-x": "https://x.com/asha" }, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    s = await statusOf(token);
    assert.ok(s.links, `links should be complete: ${JSON.stringify(s)}`);
});

test("the required question still decides: optional answers alone don't complete a mixed profile", async () => {
    const { token } = await member();
    await call("PATCH", "/me/answer", { nickname: "Ash", website: "https://asha.example" }, token);
    const s = await statusOf(token);
    assert.equal(s.basic, undefined, `basic must wait for fav-colour: ${JSON.stringify(s)}`);
});
