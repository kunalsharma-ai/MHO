// Issues #111–#114 (2026-12-08), against a real API process and a real MongoDB:
//   #112 Account Care's password check (POST /auth/delete/verify) works for a signed-in member, no captcha
//   #113 the Basic profile's name question answers the My Account name with its parts; a profile change follows the
//        once-only rule of My Account; a My Account change shows in the profile
//   #114 a follow request is stored when the configured screenshot folder is not writable
//   (#111 is in the browser: the section packages show the member area's balance, Project/sections/*/src/lib/wallet.js)
//
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/issues-111-114.test.mjs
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
const DB = `${process.env.MONGO_URL || "mongodb://127.0.0.1:27017"}/mho_i111_${Date.now()}`;
const API_DIR = process.env.API_DIR || path.resolve(here, "..");
// a file where the screenshot folder should be: the configured folder cannot be made (like a root-owned mount)
const NOT_A_DIR = path.join(os.tmpdir(), `mho-not-a-dir-${Date.now()}`);
fs.writeFileSync(NOT_A_DIR, "");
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
        { name: "fullname", label: "Full name", type: "text", category: ["patient"], ...meta },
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
        env: { ...process.env, NODE_ENV: "test", MAIL_MX_CHECK: "false", JWT_SECRET: "i111-test-secret", mongodb: DB, port: String(PORT), MHO_RATE_LIMIT_SCALE: "20", MHO_SOCIAL_SHOTS: path.join(NOT_A_DIR, "shots"), MHO_GEO_LOOKUP: "off" },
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
    fs.rmSync(NOT_A_DIR, { force: true });
    process.exit(0);
});


const SIZE = Number(process.env.SHOT_SIZE || 1500 * 1024);
const oid = (id) => new mongoose.Types.ObjectId(id);

test("#112 Account Care checks the password of the signed-in member, without a captcha", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token } = await member();
    const wrong = await call("POST", "/auth/delete/verify", { password: "not-my-password" }, token);
    assert.equal(wrong.status, 401);
    assert.deepEqual(Object.keys(wrong.body).sort(), ["data", "message", "status"]);
    assert.equal(wrong.body.status, "error");
    const right = await call("POST", "/auth/delete/verify", { password: PASSWORD }, token);
    assert.deepEqual(right.body, { status: "success", message: "Password confirmed.", data: [] });
    assert.equal((await call("POST", "/auth/delete/verify", { password: PASSWORD })).status, 401);
    // the request itself still files with the same password
    const filed = await call("POST", "/auth/delete", { action: 30, password: PASSWORD }, token);
    assert.equal(filed.status, 200, JSON.stringify(filed.body));
});

test("#113 the Basic profile name is the My Account name, with its middle name", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token, id } = await member();
    await db.collection("User").updateOne({ _id: oid(id) }, { $set: { "name.middle": "Rani", "name.last": "Kumar Verma" } });
    // an old answer from before the account name changed
    await call("PATCH", "/me/profile", { fullname: "Asha Kumar Verma" }, token);
    await db.collection("User").updateOne({ _id: oid(id) }, { $set: { "name.middle": "Rani", "name.last": "Kumar Verma" }, $unset: { selfEdits: "" } });
    const r = await call("POST", "/me", { questions: ["fullname"] }, token);
    assert.equal(r.body.data.fullname, "Asha Rani Kumar Verma");
    assert.equal(r.body.data.fullname__first, "Asha");
    assert.equal(r.body.data.fullname__middle, "Rani");
    assert.equal(r.body.data.fullname__last, "Kumar Verma");
    // saving the same name from the profile changes nothing and uses no name change
    const same = await call("PATCH", "/me/profile", { fullname: "Asha Rani Kumar Verma", fullname__first: "Asha", fullname__middle: "Rani", fullname__last: "Kumar Verma" }, token);
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal((await db.collection("User").findOne({ _id: oid(id) })).selfEdits?.name, undefined);
    // a new name in the profile goes to the account, once (the My Account rule)
    const changed = await call("PATCH", "/me/profile", { fullname: "Asha Devi Verma", fullname__first: "Asha", fullname__middle: "Devi", fullname__last: "Verma" }, token);
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const u = await db.collection("User").findOne({ _id: oid(id) });
    assert.deepEqual([u.name.first, u.name.middle, u.name.last], ["Asha", "Devi", "Verma"]);
    assert.ok(u.selfEdits?.name);
    const again = await call("PATCH", "/me/profile", { fullname: "Asha Verma", fullname__first: "Asha", fullname__middle: "", fullname__last: "Verma" }, token);
    assert.equal(again.status, 409);
    assert.deepEqual(Object.keys(again.body).sort(), ["code", "data", "message", "status"]);
    // a change on My Account shows in the profile
    await db.collection("User").updateOne({ _id: oid(id) }, { $unset: { selfEdits: "" } });
    const acc = await call("PATCH", "/me/details", { name: { first: "Asha", middle: "", last: "Sharma" } }, token);
    assert.equal(acc.status, 200, JSON.stringify(acc.body));
    const r2 = await call("POST", "/me", { questions: ["fullname"] }, token);
    assert.equal(r2.body.data.fullname, "Asha Sharma");
    assert.equal(r2.body.data.fullname__middle, "");
});

test("#114 a follow can be sent for verification when the configured screenshot folder cannot be written", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const m = await member();
    const a = await admin();
    const f = new FormData();
    f.append("platform", "YouTube");
    f.append("socialId", "@asha");
    f.append("screenshot", new Blob([Buffer.alloc(SIZE, 1)], { type: "image/png" }), "shot.png");
    const sent = await call("POST", "/follow-social/verify", f, m.token);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const id = sent.body.data[0]._id;
    const shot = await fetch(`${BASE}/follow-social/screenshot/${id}`, { headers: { authorization: `Bearer ${a.token}` } });
    assert.equal(shot.status, 200);
    assert.equal((await shot.arrayBuffer()).byteLength, SIZE);
});
