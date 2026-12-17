// Issue #56: POST /api/v1/user/check (is this email already registered?) answered 404, because the route was missing
// and "check" fell through to POST /api/v1/user/:id. Against a real API process and a real MongoDB.
//
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/issue-56-user-check.test.mjs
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
const DB = `${process.env.MONGO_URL || "mongodb://127.0.0.1:27017"}/mho_issue56_${Date.now()}`;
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
before(async () => {
    db = (await mongoose.createConnection(DB).asPromise()).db;
    const meta = { origin: HOST, isActive: true, isDeleted: false };
    await db.collection("Question").insertMany([
        { name: "country", label: "Country", type: "select", ...meta },
        { name: "state", label: "State", type: "select", ...meta },
        { name: "city", label: "City", type: "text", ...meta },
        { name: "zipcode", label: "ZIP / Postal code", type: "text", ...meta },
    ]);
    await db.collection("Category").insertMany([{ name: "patient", age: { min: 18, max: 110 }, terms: [], ...meta }]);
    server = spawn(process.execPath, ["app/server.js"], {
        cwd: API_DIR,
        env: { ...process.env, NODE_ENV: "test", MAIL_MX_CHECK: "false", JWT_SECRET: "issues-test-secret", mongodb: DB, port: String(PORT), MHO_RATE_LIMIT_SCALE: "20" },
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

test("#56 POST /user/check answers { status, message, data: [count] } instead of 404", async () => {
    const fresh = await call("POST", "/user/check", { mail: email("nobody") });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
    assert.deepEqual(fresh.body, { status: "success", message: "", data: [0] });

    const p = { firstName: "Kiran", dob: "1988-06-01", email: email("kiran"), phone: uniquePhone(), phoneCountry: "IN", country: "IN", segment: "patient", addressLater: true };
    assert.equal((await call("POST", "/account/register", { ...p, captcha: await captcha() })).status, 200);
    const taken = await call("POST", "/user/check", { mail: `  ${p.email.toUpperCase()} ` });
    assert.equal(taken.status, 200, JSON.stringify(taken.body));
    assert.deepEqual(taken.body, { status: "success", message: "", data: [1] });
    // the sign-up forms read the count with Number(data) (frontend-1) and isNaN(data) / data > 0 (web)
    assert.equal(Number(taken.body.data), 1);
    assert.equal(Number(fresh.body.data), 0);
});

test("#56 POST /user/check with no or a bad email answers data: [0], never an error", async () => {
    for (const body of [{}, { mail: "" }, { mail: 42 }, { mail: { $ne: null } }, { mail: "x".repeat(300) + "@example.com" }]) {
        const r = await call("POST", "/user/check", body);
        assert.equal(r.status, 200, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
        assert.deepEqual(r.body.data, [0], JSON.stringify(body));
    }
});

// Kunal (2026-11-28): sign-up uses the old process again: PUT /api/v1/user creates the account and the "user-created"
// event sends the register/respondent mail (link /create-password?user=&code=), POST /api/v1/user/resend sends it
// again, PATCH /api/v1/user sets the password. The sign-up form's Human check comes from /api/v1/account/captcha.
const oldSignup = (over = {}) => ({
    category: "patient", name: { first: "Neha", last: "Rao" }, gender: "Female", dob: "1991-02-03", mail: email("old"),
    phone: uniquePhone().replace(/\D/g, ""), timezone: "Asia/Kolkata", address: [{ tag: "home", country: "in" }], marketingOptIn: false, ...over,
});
test("old sign-up: PUT /user creates the account and answers { status, message, data: [] }", async () => {
    const body = oldSignup();
    const r = await call("PUT", "/user", { ...body, captcha: await captcha() });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body).sort(), ["data", "message", "status"]);
    assert.equal(r.body.status, "success");
    assert.deepEqual(r.body.data, []);
    const user = await db.collection("User").findOne({ mail: body.mail });
    assert.ok(user, "account saved");
    assert.notEqual(user.role, "admin");
    assert.deepEqual((await call("POST", "/user/check", { mail: body.mail })).body.data, [1]);

    // the same email again is refused (unique mail + site), the form shows "already registered"
    // (the API builds the unique { mail, origin } index in the background on a brand-new test database: wait for it)
    for (let i = 0; i < 100 && !(await db.collection("User").indexes()).some((x) => x.unique && x.key.mail && x.key.origin); i++) await new Promise((r) => setTimeout(r, 100));
    const again = await call("PUT", "/user", { ...body, captcha: await captcha() });
    assert.equal(again.body.status, "error");
    // one person, one account (Dec 2026): a plain "already registered" message, also for a +tag of the same address
    assert.match(again.body.message, /already registered/i);
    const tagged = await call("PUT", "/user", { ...body, mail: body.mail.replace("@", "+2@"), phone: uniquePhone().replace(/\D/g, ""), captcha: await captcha() });
    assert.match(tagged.body.message, /already registered/i);

    // a wrong or missing human check is refused
    const bad = await call("PUT", "/user", { ...oldSignup(), captcha: { id: (await captcha()).id, answer: "nope" } });
    assert.equal(bad.body.status, "error");
    assert.match(bad.body.message, /human check/i);

    // resend (old route) answers the same shape
    const rs = await call("POST", "/user/resend", { mail: body.mail, action: "resend-otp" });
    assert.equal(rs.status, 200, JSON.stringify(rs.body));
    assert.deepEqual(rs.body, { status: "success", message: "Please check your email to proceed.", data: [] });
    const none = await call("POST", "/user/resend", { mail: email("nobody") });
    assert.deepEqual(none.body.data, []);

    // the link in the mail (/create-password?user=&code=) sets the password with the old PATCH /user, then log-in works
    let otp = null;
    for (let i = 0; i < 40 && !otp; i++) {
        otp = await db.collection("OTP").findOne({ user: user._id, channel: "email" }, { sort: { _id: -1 } });
        if (!otp) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(otp, "the verification code was made by the user-created / user-resend-otp event");
    const pw = await call("PATCH", "/user", { userID: String(user._id), emailOTP: otp.code, password: PASSWORD, confirmPassword: PASSWORD });
    assert.equal(pw.body.status, "success", JSON.stringify(pw.body));
    const l = await call("POST", "/account/login", { email: body.mail, password: PASSWORD, captcha: await captcha() });
    assert.equal(l.status, 200, JSON.stringify(l.body));
});

// ---- one person, one account (Dec 2026) ------------------------------------------------------------------------------
// Both sign-up routes, the form's check and the one-time mobile change refuse an e-mail or mobile that any account in
// any brand already holds (+tags, Gmail dots, trunk 0 included) and temporary inboxes (utils/signupGuard.js).
test("one account: a second sign-up with the same e-mail or mobile is refused, in this brand or another", async () => {
    const base = { isActive: true, isDeleted: false, category: "b2c", dob: new Date("1990-01-01"), name: { first: "X" } };
    // a T2O member saved before the keys existed: phone with the trunk 0, no "+"
    await db.collection("User").insertOne({ ...base, origin: "www.turn2opinion.com", mail: "mina.k@gmail.com", phone: "940763077972" });
    const reg = async (over) => (await call("POST", "/account/register", { firstName: "Asha", dob: "1990-04-12", email: email("one"), phone: uniquePhone(), phoneCountry: "IN", country: "IN", segment: "patient", addressLater: true, ...over, captcha: await captcha() })).body;
    const t = await reg({ email: "mina.k+mho@gmail.com" });
    assert.deepEqual([t.code, t.errors?.email], ["EMAIL_TAKEN", t.message]);
    assert.match(t.message, /already registered/);
    const p = await reg({ phone: "+94 76 307 7972", phoneCountry: "LK" });
    assert.equal(p.code, "PHONE_TAKEN", JSON.stringify(p));
    const d = await reg({ email: "x@yopmail.com" });
    assert.match(d.errors?.email || "", /Temporary or disposable/);
    // the old sign-up (PUT /user) too
    const old = await call("PUT", "/user", { ...oldSignup({ mail: "MINA.K+old@gmail.com" }), captcha: await captcha() });
    assert.match(old.body.message, /already registered/);
    assert.equal(await db.collection("User").countDocuments({ mail: /mina|yopmail/ }), 1, "no second account");
    // the form's check and the e-mail check
    assert.deepEqual((await call("POST", "/user/check", { mail: "mina.k+x@gmail.com" })).body.data, [1]);
    const v = await call("POST", "/validator/email", { email: "a@mailinator.com" });
    assert.deepEqual([v.status, v.body.valid, v.body.reason], [200, false, "disposable"]);
});

test("one account: the one-time mobile change can't take another account's number and is not used up", async () => {
    const m = await member();
    const taken = await call("PATCH", "/me/details", { phone: "+94 0763077972" }, m.token);
    assert.equal(taken.status, 409, JSON.stringify(taken.body));
    const ok = await call("PATCH", "/me/details", { phone: uniquePhone() }, m.token);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
});
