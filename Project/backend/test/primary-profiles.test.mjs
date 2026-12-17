// Primary profiles and the survey history (Kunal, 2026-11-30), against a real API process and a real MongoDB:
//   - basic, financial, educational and professional profiles are primary (or what the admin sets on Profile.primary)
//   - every other profile is locked until ALL primary profiles are complete, then they all open together
//   - points only for a complete profile; a half-filled one is saved and earns nothing
//   - the survey history lists completed profile surveys (kind "profile-survey", complete, points) and real surveys
//     with their outcome; primary profiles are never in it
//
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/primary-profiles.test.mjs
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
const DB = `${process.env.MONGO_URL || "mongodb://127.0.0.1:27017"}/mho_primary_${Date.now()}`;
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
    await db.collection("Profile").insertMany([
        { name: "basic profile", slug: "basic", category: "patient", pages: [["Page 1", "q-basic"]], ...meta },
        { name: "educational profile", slug: "education", category: "patient", pages: [["Page 1", "q-edu"]], ...meta },
        // made primary by the admin, although its name is not one of the four
        { name: "money matters", slug: "money", category: "patient", pages: [["Page 1", "q-money"]], primary: true, ...meta },
        // not primary by name; two questions so it can be half filled
        { name: "lifestyle", slug: "lifestyle", category: "patient", pages: [["Page 1", "q-life1", "q-life2"]], ...meta },
        { name: "hobbies", slug: "hobbies", category: "patient", pages: [["Page 1", "q-hob"]], points: 70, ...meta },
    ]);
    await db.collection("Question").insertMany(["q-basic", "q-edu", "q-money", "q-life1", "q-life2", "q-hob"].map((name) => ({ name, label: name, type: "text", ...meta })));
    await db.collection("Category").insertMany([{ name: "patient", age: { min: 18, max: 110 }, terms: [], ...meta }]);
    server = spawn(process.execPath, ["app/server.js"], {
        cwd: API_DIR,
        env: { ...process.env, NODE_ENV: "test", MAIL_MX_CHECK: "false", JWT_SECRET: "primary-test-secret", mongodb: DB, port: String(PORT), MHO_RATE_LIMIT_SCALE: "20" },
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

// the dashboard opens after the panel terms are signed
const signed = new Set();
const dashboard = async (token) => {
    if (!signed.has(token)) {
        const c = await call("POST", "/me/consent", { termsVersion: "PT-2026.10", approvals: { terms: true, privacy: true, accuracy: true, confidential: true }, language: "en" }, token);
        assert.equal(c.status, 200, JSON.stringify(c.body));
        signed.add(token);
    }
    const r = await call("GET", "/me/dashboard", null, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data;
};
const answer = async (token, a) => assert.equal((await call("PATCH", "/me/answer", a, token)).status, 200);
const bySlug = (d) => Object.fromEntries(d.profile.sections.map((s) => [s.slug, s]));

test("primary profiles come first; the others stay locked until all primary profiles are complete, then open together", async () => {
    const { token } = await member();
    let d = await dashboard(token);
    let s = bySlug(d);
    assert.deepEqual(d.profile.sections.filter((x) => x.primary).map((x) => x.slug), ["basic", "education", "money"]);
    assert.equal(d.profile.primaryDone, false);
    assert.equal(s.lifestyle.locked, true);
    assert.equal(s.hobbies.locked, true);
    assert.equal(s.basic.locked, false);
    assert.equal(d.profile.next.slug, "basic");

    await answer(token, { "q-basic": "x", "q-edu": "x" });
    d = await dashboard(token);
    assert.equal(bySlug(d).lifestyle.locked, true, "one primary profile is still open");
    assert.equal(d.profile.next.slug, "money");

    await answer(token, { "q-money": "x" });
    d = await dashboard(token);
    s = bySlug(d);
    assert.equal(d.profile.primaryDone, true);
    assert.equal(s.lifestyle.locked, false);
    assert.equal(s.hobbies.locked, false, "all others open at the same time, not one at a time");
});

test("a half-filled profile is saved and earns nothing; points come when it is complete", async () => {
    const { token } = await member();
    await answer(token, { "q-basic": "x", "q-edu": "x", "q-money": "x", "q-life1": "x" });
    let d = await dashboard(token);
    assert.equal(bySlug(d).lifestyle.status, "in-progress");
    assert.equal(bySlug(d).lifestyle.answered, 1);
    let p = (await call("POST", "/me/points/sync", {}, token)).body.data;
    assert.equal(p.totalPoints, 150, "three primary profiles x 50, nothing for the half-filled one");
    await answer(token, { "q-life2": "x" });
    p = (await call("POST", "/me/points/sync", {}, token)).body.data;
    assert.equal(p.totalPoints, 200);
});

test("survey history: completed profile surveys tagged with their points, real surveys with their outcome, no primary profiles", async () => {
    const { token, id } = await member();
    await answer(token, { "q-basic": "x", "q-edu": "x", "q-money": "x", "q-hob": "x" });
    await call("POST", "/me/points/sync", {}, token);
    const resp = (slug, status, pts) => db.collection("Response").insertOne({ user: new mongoose.Types.ObjectId(id), survey: { slug, name: `Study ${slug}` }, status, points: pts, origin: HOST, isActive: true, isDeleted: false, createdAt: new Date(), updatedAt: new Date() });
    await resp("s-complete", "complete", 300);
    await resp("s-terminate", "terminate", 300);
    await resp("s-overquota", "overquota", 300);
    await resp("s-dropout", "dropout", 300);
    const d = await dashboard(token);
    const h = d.surveys.history;
    const profiles = h.filter((x) => x.kind === "profile-survey");
    assert.deepEqual(profiles.map((x) => [x.slug, x.status, x.points]), [["hobbies", "completed", 70]]);
    assert.ok(profiles[0].endedAt, "the day the points were credited");
    assert.ok(!h.some((x) => ["basic", "education", "money"].includes(x.slug)), "primary profiles are not surveys");
    const real = Object.fromEntries(h.filter((x) => x.kind === "survey").map((x) => [x.slug, [x.status, x.points]]));
    assert.deepEqual(real, {
        "s-complete": ["completed", 300],
        "s-terminate": ["not-qualified", 0],
        "s-overquota": ["quota-full", 0],
        "s-dropout": ["in-progress", 0],
    });
    // real surveys are never profiles
    assert.ok(!d.profile.sections.some((x) => x.slug.startsWith("s-")));
    assert.equal(d.surveys.counts.completed, 1);
    assert.equal(d.surveys.counts.profileSurveys, 1);
});
