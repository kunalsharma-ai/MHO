// Issues #100–#106 (2026-12-07), against a real API process and a real MongoDB:
//   #100 the Live help chat and Contact form questions become tickets and are mailed to the support team
//   #101 a member sees and opens only their own support tickets; a reply keeps the ticket's status
//   #103/#104 the middle name is saved with the once-only name change and returned with first and last name
//   #105 WhatsApp takes a phone number or a username
//
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/issues-100-106.test.mjs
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
const DB = `${process.env.MONGO_URL || "mongodb://127.0.0.1:27017"}/mho_i100_${Date.now()}`;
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
    await db.collection("idconfig").insertOne({ module: "support-ticket", origin: HOST, limit: 100000, prefix: "T", suffix: "", sequence: 1, minLength: 4, isActive: true, isDeleted: false });
    await db.collection("Category").insertMany([{ name: "patient", age: { min: 18, max: 110 }, terms: [], ...meta }]);
    server = spawn(process.execPath, ["app/server.js"], {
        cwd: API_DIR,
        env: { ...process.env, NODE_ENV: "test", MAIL_MX_CHECK: "false", JWT_SECRET: "i100-test-secret", mongodb: DB, port: String(PORT), MHO_RATE_LIMIT_SCALE: "20", MHO_SOCIAL_SHOTS: SHOTS, MHO_GEO_LOOKUP: "off", MHO_SUPPORT_TEAM_EMAIL: "team@example.com" },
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


test("#100 a Live help question is saved as a ticket and mailed to the team and the visitor", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const staff = await admin();
    const staffMail = (await db.collection("User").findOne({ _id: new mongoose.Types.ObjectId(staff.id) })).mail;
    const visitor = `visitor.${Date.now()}@example.com`;
    assert.equal((await call("POST", "/enquiry", { name: "Ravi", email: visitor })).status, 422);
    const r = await call("POST", "/enquiry", { name: "Ravi", email: visitor, phone: "+91 98765 43210", topic: "Rewards", message: "When do points arrive?", source: "live-chat", page: "/rewards" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body).sort(), ["data", "message", "status"]);
    assert.deepEqual(r.body.data, []);
    const ticket = await db.collection("SupportTicket").findOne({ "issueRaisedBy.email": visitor });
    assert.ok(ticket, "ticket saved");
    assert.equal(ticket.category, "live-chat");
    for (const to of ["team@example.com", staffMail]) {
        const m = (await outbox(to)).find((x) => x.template === "enquiry-team" && x.data.enquiry.email === visitor);
        assert.ok(m, `team mail to ${to}`);
        assert.equal(m.data.enquiry.message, "When do points arrive?");
    }
    assert.ok((await outbox(visitor)).some((x) => x.template === "ticket-created-user"), "visitor confirmation");
    const c = await call("POST", "/contact", { name: "Mina", email: `mina.${Date.now()}@example.com`, topic: "Partnership", message: "Hello" });
    assert.equal(c.status, 200, JSON.stringify(c.body));
});

test("#101 members see only their own tickets; staff see all; a member's reply keeps the status", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const a = await member(), b = await member(), staff = await admin();
    const aMail = (await db.collection("User").findOne({ _id: new mongoose.Types.ObjectId(a.id) })).mail;
    await db.collection("SupportTicket").insertOne({ origin: HOST, ticketNo: "T9001", subject: "Points missing", description: "<p>My points</p>", category: "rewards", status: "open", issueRaisedBy: { name: "Asha", email: aMail }, isActive: true, isDeleted: false, createdAt: new Date(), updatedAt: new Date() });
    const mine = await call("GET", "/support", null, a.token);
    const id = String(mine.body.data[0]._id);
    assert.equal(mine.body.data.length, 1);
    assert.equal((await call("GET", "/support", null, b.token)).body.data.length, 0);
    const peek = await call("GET", `/support/${id}`, null, b.token);
    assert.notEqual(peek.body?.status, "success", JSON.stringify(peek.body));
    const peekReplies = await call("GET", `/support/${id}/reply`, null, b.token);
    assert.notEqual(peekReplies.body?.status, "success");
    assert.notEqual((await call("DELETE", `/support/${id}`, null, b.token)).body?.status, "success");
    assert.ok((await call("GET", "/support", null, staff.token)).body.data.some((x) => String(x._id) === id));
    await db.collection("SupportTicket").updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { status: "in-progress" } });
    const rep = await call("PUT", `/support/${id}/reply`, { message: "<p>Any news?</p>" }, a.token);
    assert.equal(rep.body?.status, "success", JSON.stringify(rep.body));
    assert.equal((await db.collection("SupportTicket").findOne({ _id: new mongoose.Types.ObjectId(id) })).status, "in-progress");
});

test("#103 #104 the middle name is changed with the name, once, and returned with first and last", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token, id } = await member();
    assert.equal((await call("PATCH", "/me/details", { name: { first: "Asha", middle: "K4", last: "Rao" } }, token)).status, 422);
    const r = await call("PATCH", "/me/details", { name: { first: "Asha", middle: "Kumari", last: "Rao" } }, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const u = await db.collection("User").findOne({ _id: new mongoose.Types.ObjectId(id) });
    assert.equal(u.name.middle, "Kumari");
    assert.equal((await call("PATCH", "/me/details", { name: { first: "Asha", middle: "", last: "Rao" } }, token)).status, 409);
    const j = await call("GET", "/me/consent", null, token);
    const flat = JSON.stringify(j.body);
    assert.ok(flat.includes('"middleName":"Kumari"'), flat.slice(0, 400));
});

test("#105 WhatsApp accepts a phone number or a username", async (t) => {
    if (!ok) return t.skip("no MongoDB");
    const { token } = await member();
    for (const v of ["+919876543210", "asha.rao", "@asha_rao"]) {
        const r = await call("PATCH", "/me/answer", { "social-media-whatsapp": v }, token);
        assert.equal(r.body.status, "success", `${v}: ${JSON.stringify(r.body)}`);
    }
    for (const v of ["call me", "12", "@@"]) {
        const r = await call("PATCH", "/me/answer", { "social-media-whatsapp": v }, token);
        assert.equal(r.body.status, "error", v);
    }
});
