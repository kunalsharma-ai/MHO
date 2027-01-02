// MADP Panel API Contract 1.14.0, admin.teens.guardian_address: support changes the parent or guardian's e-mail on a
// teen registration still waiting for them (the teen typed it wrong), and the approval link goes to the new address.
// Needs a MongoDB: MONGO_TEST_URL, default mongodb://127.0.0.1:27017. Skips when none is reachable. Run: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import mongoose from "mongoose";

process.env.JWT_SECRET ||= "test-secret-for-the-madp-admin-api-0123456789";
process.env.NODE_ENV = "test"; // lib/mail.js keeps the mails in testOutbox
const BASE = process.env.MONGO_TEST_URL || "mongodb://127.0.0.1:27017";
const DB = `madp_guardian_email_test_${process.pid}_${Date.now()}`;
const ORIGIN = "www.myhealthopinions.com";
const OTHER = "www.other-brand.example";

let up = false, server, url, User, GuardianLink, testOutbox, token, pending, expired, unverified, approved, other;

before(async () => {
    try {
        await mongoose.connect(`${BASE}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    ({ User, GuardianLink } = await import("../app/model/index.js"));
    ({ testOutbox } = await import("../app/lib/mail.js"));
    const { generate } = await import("../utils/token.js");
    const { default: adminRouter } = await import("../app/admin/routes.js");
    const col = User.collection;
    const admin = await col.insertOne({ origin: ORIGIN, role: "admin", name: { first: "Ada" }, mail: "ada@example.invalid", category: "b2c", isDeleted: false });
    const y = new Date().getUTCFullYear() - 15;
    const day = 86400000;
    const teen = async (first, link, origin = ORIGIN) => {
        const id = (await col.insertOne({ origin, role: "user", category: "minor patient", isDeleted: false, createdAt: new Date(), name: { first, last: "Demo" }, mail: `${first.toLowerCase()}@example.invalid`, dob: new Date(`${y}-01-10`) })).insertedId;
        await GuardianLink.create({ minor: id, origin, status: "pending", parentEmail: `dad.${first.toLowerCase()}@example.invalid`, ...link });
        return String(id);
    };
    pending = await teen("Goodluck", { sentAt: new Date(), tokenHash: "x".repeat(64), expiresAt: new Date(Date.now() + 5 * day) });
    expired = await teen("Esha", { sentAt: new Date(Date.now() - 9 * day), tokenHash: "y".repeat(64), expiresAt: new Date(Date.now() - 2 * day) });
    unverified = await teen("Pia", {});
    approved = await teen("Ana", { sentAt: new Date(), status: "approved", decidedAt: new Date() });
    other = await teen("Mona", { sentAt: new Date() }, OTHER);
    token = generate({ _id: String(admin.insertedId), origin: ORIGIN, role: "admin" });
    const app = express();
    app.use("/api/v1/admin", adminRouter);
    server = app.listen(0);
    url = `http://127.0.0.1:${server.address().port}/api/v1/admin`;
});

after(async () => {
    if (!up) return;
    server?.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const call = (method, path, body) =>
    fetch(`${url}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "x-madp-origin": ORIGIN, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
const put = (id, body) => call("PUT", `/teens/registrations/${id}/guardian-email`, body);
const reason = "Teen typed his father's e-mail wrong";
const links = (id) => GuardianLink.find({ minor: new mongoose.Types.ObjectId(id) }).sort({ requestedAt: -1, _id: -1 }).lean();
const mailSwitch = async (on) => {
    const r = await call("PUT", "/switches/email_admin_actions", { on, reason: "Testing guardian e-mail" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    (await import("../app/admin/switches.js")).forget();
};

test("discovery declares admin.teens.guardian_address on contract 1.14.0", async () => {
    const { discoveryFor, CONTRACT_VERSION } = await import("../app/utils/madpContract.js");
    assert.ok(["1.14.0", "1.15.0", "1.16.0", "1.18.0", "1.19.0", "1.20.0", "1.21.0", "1.22.0", "1.23.0", "1.24.0", "1.25.0", "1.27.0"].includes(CONTRACT_VERSION));
    assert.ok(discoveryFor(ORIGIN).capabilities.includes("admin.teens.guardian_address"));
    const { ADMIN_CAPABILITIES } = await import("../app/admin/routes.js");
    assert.ok(ADMIN_CAPABILITIES.includes("admin.teens.guardian_address"));
});

test("refuses without a reason, a bad address, the teen's own address and the same address", async (t) => {
    if (!up) return t.skip("no MongoDB");
    assert.equal((await put(pending, { email: "father@example.invalid" })).body.code, "reason_required");
    assert.equal((await put(pending, { email: "not-an-email", reason })).status, 422);
    assert.equal((await put(pending, { email: "Goodluck@example.invalid", reason })).body.code, "guardian_own_email");
    assert.equal((await put(pending, { email: "esha@example.invalid", reason })).body.code, "guardian_is_teen");
    const same = await put(pending, { email: "Dad.Goodluck@example.invalid", reason });
    assert.equal(same.status, 409);
    assert.equal(same.body.code, "unchanged");
});

test("refuses once the parent answered, and on another brand", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const r = await put(approved, { email: "someone.new@example.invalid", reason });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "bad_state");
    assert.equal((await put(other, { email: "x.mona@example.invalid", reason })).status, 404);
});

test("switch on: the old link is revoked and the approval mail goes to the new address", async (t) => {
    if (!up) return t.skip("no MongoDB");
    await mailSwitch(true);
    testOutbox.length = 0;
    const r = await put(pending, { email: " Father.Goodluck@Example.invalid ", reason, ticket_no: "T-1001" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body.data;
    assert.equal(d.status, "pending_guardian_approval");
    assert.equal(d.linkSent, true);
    assert.equal(d.linkReason, null);
    assert.ok(!d.after.email.includes("father.goodluck"), "the answer is masked");
    const [fresh, old] = await links(pending);
    assert.equal(fresh.parentEmail, "father.goodluck@example.invalid");
    assert.equal(fresh.status, "pending");
    assert.ok(fresh.sentAt && fresh.tokenHash);
    assert.equal(old.status, "revoked");
    assert.equal(old.tokenHash, null, "the old code stops working");
    assert.equal(old.revokedBy.ticketNo, "T-1001");
    assert.equal(testOutbox.length, 1);
    assert.equal(testOutbox[0].to, "father.goodluck@example.invalid");
    assert.equal(testOutbox[0].template, "parent-approval");
    assert.match(testOutbox[0].data.approve_url, new RegExp(`link=${fresh._id}&code=`));
    // the expired request opens again for the new address
    const e = await put(expired, { email: "mother.esha@example.invalid", reason: "Wrong address at sign-up" });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assert.equal(e.body.data.status, "pending_guardian_approval");
    assert.equal(testOutbox.at(-1).to, "mother.esha@example.invalid");
    await mailSwitch(false);
});

test("before the teen verified: the address changes and verifying will send it; switch off: nothing is sent", async (t) => {
    if (!up) return t.skip("no MongoDB");
    testOutbox.length = 0;
    const r = await put(unverified, { email: "mum.pia@example.invalid", reason: "Wrong address at sign-up" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.linkSent, false);
    assert.equal(r.body.data.linkReason, "teen_not_verified");
    assert.equal(r.body.data.status, "initial_registration");
    const [fresh] = await links(unverified);
    assert.equal(fresh.parentEmail, "mum.pia@example.invalid");
    assert.equal(fresh.sentAt, null);
    // switch off, after the first mail went out: changed, not sent
    const off = await put(pending, { email: "real.father@example.invalid", reason: "Second correction from the family" });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.data.linkReason, "email_off");
    assert.equal(testOutbox.length, 0);
});
