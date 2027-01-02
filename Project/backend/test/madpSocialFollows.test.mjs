// MADP Panel API Contract 1.11.0: members' social follow requests in MADP (admin.social_follows). MADP lists them,
// shows the screenshot and approves (points credited once, in the Reward ledger) or rejects with a reason.
// Needs a MongoDB: MONGO_TEST_URL, default mongodb://127.0.0.1:27017. Skips when none is reachable. Run: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import express from "express";
import mongoose from "mongoose";

process.env.JWT_SECRET ||= "test-secret-for-the-madp-admin-api-0123456789";
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), "mho-shots-"));
process.env.MHO_SOCIAL_SHOTS = SHOTS;
const BASE = process.env.MONGO_TEST_URL || "mongodb://127.0.0.1:27017";
const DB = `madp_social_follows_test_${process.pid}_${Date.now()}`;
const ORIGIN = "www.myhealthopinions.com";
const OTHER = "www.other-brand.example";

let up = false, server, url, token, otherToken, db, asha, ravi, pend, pend2, other;

before(async () => {
    try {
        await mongoose.connect(`${BASE}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    const models = await import("../app/model/index.js");
    await Promise.all(Object.values(models).map((m) => m.init?.().then(() => m.createIndexes()).catch(() => {})));
    const { generate } = await import("../utils/token.js");
    const { default: adminRouter } = await import("../app/admin/routes.js");
    db = mongoose.connection.db;
    const users = db.collection("User");
    const base = (origin, d = 0) => ({ origin, isActive: true, isDeleted: false, createdAt: new Date(Date.now() - d * 60000), updatedAt: new Date() });
    const admin = await users.insertOne({ ...base(ORIGIN), role: "admin", name: { first: "Ada" }, mail: "ada@example.invalid", category: "patient" });
    const admin2 = await users.insertOne({ ...base(OTHER), role: "admin", name: { first: "Bo" }, mail: "bo@example.invalid", category: "patient" });
    asha = (await users.insertOne({ ...base(ORIGIN), name: { first: "Asha", last: "Demo" }, mail: "asha@example.invalid", category: "patient" })).insertedId;
    ravi = (await users.insertOne({ ...base(ORIGIN), name: { first: "Ravi", last: "Demo" }, mail: "ravi@example.invalid", category: "patient" })).insertedId;
    token = generate({ _id: String(admin.insertedId), origin: ORIGIN, role: "admin" });
    otherToken = generate({ _id: String(admin2.insertedId), origin: OTHER, role: "admin" });
    fs.writeFileSync(path.join(SHOTS, "shot1.png"), Buffer.from("89504e470d0a1a0a", "hex"));
    const sf = db.collection("SocialFollow");
    pend = (await sf.insertOne({ ...base(ORIGIN, 10), user: asha, platform: "instagram", socialId: "@asha", screenshot: "shot1.png", status: "pending", points: 50 })).insertedId;
    pend2 = (await sf.insertOne({ ...base(ORIGIN, 5), user: ravi, platform: "facebook", socialId: "ravi.demo", screenshot: "", status: "pending", points: 30 })).insertedId;
    await sf.insertOne({ ...base(ORIGIN, 20), user: ravi, platform: "instagram", socialId: "@ravi", screenshot: "", status: "approved", points: 50 });
    other = (await sf.insertOne({ ...base(OTHER, 1), user: asha, platform: "instagram", socialId: "@x", screenshot: "", status: "pending", points: 50 })).insertedId;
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
    fs.rmSync(SHOTS, { recursive: true, force: true });
});

const call = (method, p, body, { as = ORIGIN } = {}) =>
    fetch(`${url}${p}`, {
        method,
        headers: { authorization: `Bearer ${as === ORIGIN ? token : otherToken}`, "x-madp-origin": as, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

test("discovery declares 1.11.0 with admin.social_follows", async () => {
    const { CONTRACT_VERSION, CAPABILITIES } = await import("../utils/madpContract.js");
    assert.ok(["1.11.0", "1.12.0", "1.14.0", "1.15.0", "1.16.0", "1.18.0", "1.19.0", "1.20.0", "1.21.0", "1.22.0", "1.23.0", "1.24.0", "1.25.0", "1.27.0"].includes(CONTRACT_VERSION));
    assert.ok(CAPABILITIES.includes("admin.social_follows"));
});

test("the queue lists this brand's waiting requests, oldest first, e-mail masked, with counts", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const r = await call("GET", "/social-follows");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body.data;
    assert.equal(d.total, 2);
    assert.deepEqual(d.counts, { pending: 2, approved: 1, rejected: 0 });
    assert.deepEqual(d.items.map((x) => x.handle), ["@asha", "ravi.demo"]);
    assert.equal(d.items[0].member.email, "a***@example.invalid");
    assert.equal(d.items[0].hasScreenshot, true);
    assert.deepEqual(d.platforms, ["facebook", "instagram"]);
    const mine = await call("GET", `/social-follows?status=all&member=${ravi}`);
    assert.equal(mine.body.data.total, 2);
    const page = await call("GET", "/social-follows?status=all&limit=1&page=2");
    assert.equal(page.body.data.items.length, 1);
    assert.equal(page.body.data.pageSize, 1);
    assert.equal((await call("GET", "/social-follows?status=nope")).status, 400);
});

test("one request comes with its screenshot; another brand's request is not found", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const r = await call("GET", `/social-follows/${pend}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.screenshot.contentType, "image/png");
    assert.equal(r.body.data.screenshot.data, Buffer.from("89504e470d0a1a0a", "hex").toString("base64"));
    assert.equal((await call("GET", `/social-follows/${other}`)).status, 404);
});

test("approve credits the points once; an approved request is final; reject needs a reason", async (t) => {
    if (!up) return t.skip("no MongoDB");
    assert.equal((await call("POST", `/social-follows/${pend}/decision`, { decision: "approve" })).status, 400);
    const a = await call("POST", `/social-follows/${pend}/decision`, { decision: "approve", reason: "Screenshot shows the follow" });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(a.body.data, { id: String(pend), member: String(asha), before: { status: "pending" }, after: { status: "approved" }, points: 50, credited: true });
    const rewards = await db.collection("Reward").find({ user: asha, "reference.id": pend }).toArray();
    assert.equal(rewards.length, 1);
    assert.equal(rewards[0].reward, 50);
    assert.equal(rewards[0].status, "Approved");
    assert.equal((await call("POST", `/social-follows/${pend}/decision`, { decision: "reject", reason: "Changed my mind" })).status, 409);
    const doc = await db.collection("SocialFollow").findOne({ _id: pend });
    assert.equal(doc.reason, "Screenshot shows the follow");
    assert.match(doc.decidedByAdmin, /^token:/);
    const r = await call("POST", `/social-follows/${pend2}/decision`, { decision: "reject", reason: "No screenshot attached" });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.credited, false);
    assert.equal(await db.collection("Reward").countDocuments({ user: ravi }), 0);
    const list = await call("GET", "/social-follows?status=rejected");
    assert.equal(list.body.data.items[0].reason, "No screenshot attached");
    assert.equal((await call("POST", `/social-follows/${other}/decision`, { decision: "approve", reason: "Other brand" })).status, 404);
});
