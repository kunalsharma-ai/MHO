// MADP's Profiles and Surveys screens on MHO showed nothing in every segment (Kunal, 2 Dec 2026). MADP asks per
// segment with the panel's Category name; profiles, surveys and members on a brand can carry other spellings of the
// same segment ("Caregiver", "care giver", "Professional", "healthcare professional"). Needs a MongoDB:
// MONGO_TEST_URL, default mongodb://127.0.0.1:27017. Skips when none is reachable. DEMO data only.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import mongoose from "mongoose";

process.env.JWT_SECRET ||= "test-secret-for-the-madp-admin-api-0123456789";
const BASE = process.env.MONGO_TEST_URL || "mongodb://127.0.0.1:27017";
const DB = `madp_segments_test_${process.pid}_${Date.now()}`;
const ORIGIN = "www.myhealthopinions.com";

let up = false, server, url, token;

before(async () => {
    try {
        await mongoose.connect(`${BASE}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    const { User, Profile, Survey, Category } = await import("../app/model/index.js");
    const { generate } = await import("../utils/token.js");
    const { default: adminRouter } = await import("../app/admin/routes.js");
    const base = { origin: ORIGIN, isDeleted: false, isActive: true, createdAt: new Date(), updatedAt: new Date() };
    const admin = await User.collection.insertOne({ ...base, role: "admin", name: { first: "Demo", last: "Admin" }, mail: "demo-admin@example.invalid", category: "admin" });
    token = generate({ _id: String(admin.insertedId), origin: ORIGIN, role: "admin" });
    // segments as the brand's Category records name them
    await Category.collection.insertMany(["professional", "patient", "caregivers", "minor patient"].map((name) => ({ ...base, name })));
    // the bank Kunal uploaded spells them "healthcare professional", "patient", "care giver"; older rows differ again
    await Profile.collection.insertMany([
        { ...base, slug: "basic", name: "basic profile", category: "healthcare professional", pages: [["Basic", "gender"]] },
        { ...base, slug: "practice", name: "practice profile", category: "Healthcare Professional", pages: [["Practice", "specialty"]] },
        { ...base, slug: "basic", name: "basic profile", category: "patient", pages: [["Basic", "gender"]] },
        { ...base, slug: "basic", name: "basic profile", category: "care giver", pages: [["Basic", "gender"]] },
        { ...base, slug: "teen-basic", name: "teen basic", category: "minor patient", pages: [["Basic", "gender"]] },
    ]);
    await Survey.collection.insertMany([
        { ...base, slug: "demo-hcp", name: "Demo HCP study", category: "healthcare professional", status: "active", points: 100, loi: 10 },
        { ...base, slug: "demo-carer", name: "Demo carer study", category: "Caregiver", status: "draft", points: 50, loi: 8 },
    ]);
    await User.collection.insertMany([
        { ...base, role: "respondent", category: "care giver", mail: "demo-cg1@example.invalid", name: { first: "Demo" } },
        { ...base, role: "respondent", category: "Caregiver", mail: "demo-cg2@example.invalid", name: { first: "Demo" } },
    ]);
    const app = express();
    app.use((req, res, next) => { req.origin = req.headers.host; next(); });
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

const get = (path) => fetch(`${url}${path}`, { headers: { authorization: `Bearer ${token}`, "x-madp-origin": ORIGIN } }).then(async (r) => ({ status: r.status, body: await r.json() }));
const data = (r) => r.body.data;

test("each segment tab lists its own profiles, whatever spelling they were saved with", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const slugs = async (segment) => data(await get(`/profiles?category=${encodeURIComponent(segment)}`)).map((p) => p.slug).sort();
    assert.deepEqual(await slugs("professional"), ["basic", "practice"]);
    assert.deepEqual(await slugs("patient"), ["basic"], "a teen profile is not an adult patient profile");
    assert.deepEqual(await slugs("caregivers"), ["basic"]);
    assert.deepEqual(await slugs("minor patient"), ["teen-basic"]);
    assert.deepEqual(await slugs("healthcare professional"), ["basic", "practice"], "the exact name still works");
});

test("surveys are listed per segment the same way", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const names = async (segment) => data(await get(`/surveys?category=${encodeURIComponent(segment)}`)).map((s) => s.slug).sort();
    assert.deepEqual(await names("professional"), ["demo-hcp"]);
    assert.deepEqual(await names("caregivers"), ["demo-carer"]);
    assert.deepEqual(await names("patient"), []);
});

test("segment member counts add up every spelling", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const segs = data(await get("/segments"));
    assert.equal(segs.find((s) => s.name === "caregivers").members.active, 2);
});

test("completion report counts the segment's members", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const rows = data(await get("/profiles/completion?category=caregivers")).profiles;
    assert.deepEqual(rows.map((r) => [r.slug, r.members]), [["basic", 2]]);
});

test("member Surveys page: a survey saved as \"caregiver\" is available to a \"care giver\" member", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const { Survey, User } = await import("../app/model/index.js");
    const { surveysFor } = await import("../app/lib/dashboard.js");
    await Survey.collection.insertOne({ origin: ORIGIN, slug: "demo-live-carer", name: "Demo live carer study", category: "caregiver", status: "active", points: 80, loi: 9, isActive: true, isDeleted: false, createdAt: new Date() });
    const member = await User.collection.findOne({ mail: "demo-cg1@example.invalid" });
    const s = await surveysFor(member, { sections: [] });
    assert.deepEqual(s.available.map((x) => x.slug), ["demo-live-carer"]);
});
