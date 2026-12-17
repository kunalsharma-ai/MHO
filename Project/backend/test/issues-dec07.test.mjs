// Kunal's issue list of 2026-12-07, against a real API process and a real MongoDB:
//   - every profile opens with ONE call (POST /question/bundle) that answers what the many single calls answered
//   - the visitor's country (GET /geo/country) from a CDN header when there is one
//   - follow MHO on social media: the pages, a member's request with a screenshot, the admin's approval credits once
//   - name and mobile number can each be changed once (PATCH /me/details)
//   - the new password must differ from the current one
//   - social accounts: WhatsApp digits only, the others a profile link only
//
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/issues-dec07.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
// one person, one account (Dec 2026): every test sign-up needs its own mobile number
let phoneN = 0;
const PHONE_BASE = 9000000000 + Math.floor(Math.random() * 80000000);
const uniquePhone = () => `+91 ${PHONE_BASE + phoneN++}`;

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 5000 + Math.floor(Math.random() * 900) + 50;
const HOST = `127.0.0.1:${PORT}`;
const BASE = `http://${HOST}/api/v1`;
const DB = `${process.env.MONGO_URL || "mongodb://127.0.0.1:27017"}/mho_dec07_${Date.now()}`;
const API_DIR = process.env.API_DIR || path.resolve(here, "..");
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), "mho-shots-"));
let server, db, ok = false;

async function call(method, url, body, token, extra = {}) {
    const isForm = body instanceof FormData;
    const res = await fetch(`${BASE}${url}`, {
        method,
        headers: { ...(isForm ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
        body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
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
const PASSWORD = "Sunrise-Clinic-42";
async function member() {
    const p = { firstName: "Asha", dob: "1990-04-12", email: `asha.${Date.now()}.${n++}@example.com`, phone: uniquePhone(), phoneCountry: "IN", country: "IN", state: "DL", city: "New Delhi", postalCode: "110001", segment: "patient" };
    const r = await call("POST", "/account/register", { ...p, captcha: await captcha() });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mail = (await outbox(p.email)).find((m) => m.template === "respondent");
    await call("POST", "/account/set-password", { user: mail.data.user._id, code: mail.data.otp.code, password: PASSWORD, confirmPassword: PASSWORD });
    const l = await call("POST", "/account/login", { email: p.email, password: PASSWORD, captcha: await captcha() });
    assert.equal(l.status, 200, JSON.stringify(l.body));
    return { token: l.body.token, id: mail.data.user._id };
}
async function admin() {
    const m = await member();
    await db.collection("User").updateOne({ _id: new mongoose.Types.ObjectId(m.id) }, { $set: { role: "admin" } });
    return m;
}

before(async () => {
    try { db = (await mongoose.createConnection(DB, { serverSelectionTimeoutMS: 1500 }).asPromise()).db; } catch { return; }
    const meta = { origin: HOST, isActive: true, isDeleted: false };
    await db.collection("Profile").insertMany([{ name: "work", slug: "work", category: "patient", pages: [["Work", "job", "dept"]], ...meta }]);
    await db.collection("Question").insertMany([
        { name: "job", label: "Job", type: "select", category: ["patient"], ...meta },
        { name: "dept", label: "Department", type: "select", parent: "job", category: ["patient"], ...meta },
        { name: "twice", label: "One", type: "text", category: ["patient"], ...meta },
        { name: "twice", label: "Two", type: "text", category: ["patient"], ...meta },
    ]);
    await db.collection("Option").insertMany([
        { question: "job", label: "Nurse", value: "nurse", ...meta },
        { question: "job", label: "Driver", value: "driver", ...meta },
        { question: "dept", label: "Ward", value: "ward", parentValue: ["nurse"], ...meta },
    ]);
    await db.collection("Category").insertMany([{ name: "patient", age: { min: 18, max: 110 }, terms: [], ...meta }]);
    server = spawn(process.execPath, ["app/server.js"], {
        cwd: API_DIR,
        env: { ...process.env, NODE_ENV: "test", MAIL_MX_CHECK: "false", JWT_SECRET: "dec07-test-secret", mongodb: DB, port: String(PORT), MHO_RATE_LIMIT_SCALE: "20", MHO_SOCIAL_SHOTS: SHOTS, MHO_GEO_LOOKUP: "off" },
        stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    for (let i = 0; i < 100; i++) {
        try { if ((await fetch(`${BASE}/account/location/countries`)).ok) { ok = true; return; } } catch {}
        await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`API did not start:\n${log}`);
});
after(async () => {
    server?.kill();
    await db?.dropDatabase().catch(() => {});
    await mongoose.disconnect();
    fs.rmSync(SHOTS, { recursive: true, force: true });
    process.exit(0);
});

test("one bundle call answers what one call per question and per option list answered", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token } = await member();
    const b = await call("POST", "/question/bundle", { names: ["dept", "twice"] }, token);
    assert.equal(b.status, 200, JSON.stringify(b.body));
    const [{ questions, options }] = b.body.data;
    // the parent question comes along; a name the panel has twice is left out, like POST /question
    assert.deepEqual(questions.map((q) => q.name).sort(), ["dept", "job"]);
    const single = await call("POST", "/question", { name: "dept" }, token);
    assert.deepEqual(questions.find((q) => q.name === "dept")._id, single.body.data[0]._id);
    assert.deepEqual(options.map((o) => o.value).sort(), ["driver", "nurse", "ward"]);
    const skip = await call("POST", "/question/bundle", { names: ["dept"], skipOptions: ["job"] }, token);
    assert.deepEqual(skip.body.data[0].options.map((o) => o.value), ["ward"]);
    assert.equal((await call("POST", "/question/bundle", { names: ["dept"] })).status, 401);
});

test("answers are gzipped when the browser accepts it", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const res = await fetch(`${BASE}/question/all-questions`, { headers: { "accept-encoding": "gzip" } });
    // tiny answers stay plain; the header is there whenever the body is over 1 KB
    const len = Number(res.headers.get("content-length") || 0);
    if (res.headers.get("content-encoding") !== "gzip") assert.ok(len < 1024, `not gzipped (${len} bytes)`);
});

test("the visitor's country comes from a CDN header, and is empty rather than failing without one", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const a = await call("GET", "/geo/country", null, null, { "cf-ipcountry": "in" });
    assert.deepEqual(a.body, { status: "success", message: "", data: [{ country: "IN", source: "header" }] });
    const b = await call("GET", "/geo/country");
    assert.equal(b.status, 200);
    assert.equal(b.body.data[0].country, "");
});

test("follow MHO: pages are listed, a request waits for the admin, approval credits the points once", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const m = await member();
    const a = await admin();
    const list = await call("GET", "/socials", null, m.token);
    assert.equal(list.status, 200);
    assert.ok(list.body.data.some((s) => s.platform === "Instagram" && /^https:\/\//.test(s.link)));
    const form = () => {
        const f = new FormData();
        f.append("platform", "Instagram");
        f.append("socialId", "@asha");
        f.append("screenshot", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "shot.png");
        return f;
    };
    const sent = await call("POST", "/follow-social/verify", form(), m.token);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal((await call("POST", "/follow-social/verify", form(), m.token)).status, 409);
    const id = sent.body.data[0]._id;
    assert.equal((await call("GET", "/socials", null, m.token)).body.data.find((s) => s.platform === "Instagram").status, "pending");
    // only an admin decides, and sees the screenshot
    assert.equal((await call("PATCH", `/follow-social/verify/${id}`, { status: "approve" }, m.token)).status, 403);
    assert.equal((await fetch(`${BASE}/follow-social/screenshot/${id}`, { headers: { authorization: `Bearer ${m.token}` } })).status, 403);
    assert.equal((await fetch(`${BASE}/follow-social/screenshot/${id}`, { headers: { authorization: `Bearer ${a.token}` } })).status, 200);
    const all = await call("GET", "/follow-social/verify", null, a.token);
    assert.ok(all.body.data.some((r) => r._id === id && r.created.By._id === m.id));
    assert.equal((await call("PATCH", `/follow-social/verify/${id}`, { status: "approve" }, a.token)).status, 200);
    assert.equal((await call("PATCH", `/follow-social/verify/${id}`, { status: "approve" }, a.token)).status, 200);
    const pts = (await call("GET", "/me/points", null, m.token)).body.data;
    assert.equal(pts.bySource.social, 50);
    assert.equal(pts.history.filter((h) => h.kind === "social").length, 1);
    assert.equal((await call("GET", "/socials", null, m.token)).body.data.find((s) => s.platform === "Instagram").status, "approved");
});

test("name and mobile number can each be changed once", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token } = await member();
    assert.equal((await call("PATCH", "/me/details", { phone: "98765abc" }, token)).status, 422);
    assert.equal((await call("PATCH", "/me/details", { name: { first: "4sha" } }, token)).status, 422);
    const p = await call("PATCH", "/me/details", { phone: "+91 91234 56789" }, token);
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.deepEqual(Object.keys(p.body).sort(), ["data", "message", "status"]);
    assert.equal(p.body.data[0].phone, "+919123456789");
    const again = await call("PATCH", "/me/details", { phone: "+91 91234 56788" }, token);
    assert.equal(again.status, 409);
    assert.match(again.body.message, /only once|already changed/i);
    assert.equal((await call("PATCH", "/me/details", { name: { first: "Asha", last: "Rao" } }, token)).status, 200);
    assert.equal((await call("PATCH", "/me/details", { name: { first: "Asha", last: "Roy" } }, token)).status, 409);
    const me = (await call("GET", "/me", null, token)).body.data;
    assert.equal(me.name.last, "Rao");
    assert.ok(me.selfEdits?.name && me.selfEdits?.phone);
});

test("the new password must differ from the current one", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token } = await member();
    const r = await call("PATCH", "/me", { oldPassword: PASSWORD, newPassword: PASSWORD, cnfPassword: PASSWORD }, token);
    assert.equal(r.body.status, "error");
    assert.match(r.body.message, /different/);
});

test("social accounts: WhatsApp takes digits only, the others a profile link on their own site", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token } = await member();
    const bad = [
        { "social-media-whatsapp": "call me" },
        { "social-media-instagram": "asha" },
        { "social-media-instagram": "https://www.facebook.com/asha" },
        { "social-media-x": "https://x.com/" },
    ];
    for (const b of bad) assert.equal((await call("PATCH", "/me/answer", b, token)).body.status, "error", JSON.stringify(b));
    const good = { "social-media-whatsapp": "+919876543210", "social-media-instagram": "https://instagram.com/asha", "social-media-x": "https://twitter.com/asha", "social-media-youtube": "" };
    const r = await call("PATCH", "/me/answer", good, token);
    assert.equal(r.body.status, "success", JSON.stringify(r.body));
});
