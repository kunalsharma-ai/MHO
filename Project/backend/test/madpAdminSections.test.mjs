// MADP issue #134 (MyHealthOpinions): the console's Segments, Audiences, Surveys, Points, Quality, Ticket desk and Teen Panel screens on
// this panel's own records, through the admin API with the brand's admin token. Needs a MongoDB: MONGO_TEST_URL,
// default mongodb://127.0.0.1:27017. Skips when none is reachable. Run: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import mongoose from "mongoose";

process.env.JWT_SECRET ||= "test-secret-for-the-madp-admin-api-0123456789";
const BASE = process.env.MONGO_TEST_URL || "mongodb://127.0.0.1:27017";
const DB = `madp_sections_test_${process.pid}_${Date.now()}`;
const ORIGIN = "www.myhealthopinions.com";
const OTHER = "www.other-brand.example";
const MADP_A = "11111111-1111-4111-8111-111111111111";
const MADP_B = "22222222-2222-4222-8222-222222222222";

let up = false, server, url, models, token, ids = {};

const yearsAgo = (n) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - n); d.setUTCDate(d.getUTCDate() - 2); return d; };

before(async () => {
    try {
        await mongoose.connect(`${BASE}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    models = await import("../app/model/index.js");
    const { generate } = await import("../utils/token.js");
    const { default: adminRouter } = await import("../app/admin/routes.js");
    const { User, Category, Answers, Survey, SupportTicket, SupportComment, Reward, Response, GuardianLink } = models;
    const col = User.collection;
    const admin = await col.insertOne({ origin: ORIGIN, role: "admin", name: { first: "Ada" }, mail: "ada@example.invalid", category: "b2c", isDeleted: false });
    const base = { origin: ORIGIN, role: "user", isDeleted: false, createdAt: new Date(), updatedAt: new Date() };
    const mina = await col.insertOne({ ...base, name: { first: "Mina", last: "Member" }, mail: "mina@example.invalid", category: "patient", dob: yearsAgo(30), qualityScore: 40, address: [{ country: "in" }], isVerified: { email: "verified" } });
    const ravi = await col.insertOne({ ...base, name: { first: "Ravi", last: "Kumar" }, mail: "ravi@example.invalid", category: "healthcare professional", dob: yearsAgo(45), address: [{ country: "in" }], referredBy: String(mina.insertedId) });
    const closed = await col.insertOne({ ...base, name: { first: "Gone" }, mail: "gone@example.invalid", category: "patient", dob: yearsAgo(25), accountStatus: "suspended" });
    const teen = await col.insertOne({ ...base, name: { first: "Tara", last: "Teen" }, mail: "tara@example.invalid", category: "minor patient", dob: yearsAgo(15), accountStatus: "active" });
    await GuardianLink.collection.insertOne({ minor: teen.insertedId, parentEmail: "parent@example.invalid", status: "approved", sentAt: new Date(), requestedAt: new Date(), decidedAt: new Date(), accepted: [{ name: "parent-consent", body: "x", isRequired: true }], origin: ORIGIN, createdAt: new Date(), updatedAt: new Date() });
    await col.insertOne({ origin: OTHER, role: "user", name: { first: "Other" }, mail: "x@example.invalid", category: "b2c", isDeleted: false });
    for (let i = 0; i < 4; i++) await col.insertOne({ ...base, name: { first: `Ref${i}` }, mail: `ref${i}@example.invalid`, category: "patient", dob: yearsAgo(22), referredBy: String(mina.insertedId) });
    Object.assign(ids, { mina: String(mina.insertedId), ravi: String(ravi.insertedId), closed: String(closed.insertedId), teen: String(teen.insertedId) });
    await Category.collection.insertMany(["patient", "healthcare professional", "care giver", "minor patient"].map((name) => ({ origin: ORIGIN, name, isDeleted: false, isActive: true })));
    await Answers.collection.insertOne({ origin: ORIGIN, user: ids.mina, question: "pets", answer: ["dog"], isDeleted: false });
    await Reward.collection.insertOne({ origin: ORIGIN, user: mina.insertedId, activity: "Profile completed: basic", reward: 50, reference: { id: new mongoose.Types.ObjectId(), source: "Profile" }, status: "Approved", balance: 50, isDeleted: false, createdAt: new Date(Date.now() - 1000) });
    await SupportTicket.collection.insertOne({ origin: ORIGIN, ticketNo: "MHO-0001", subject: "Please delete my account", description: "I want to delete my account", status: "new", issueRaisedBy: { name: "Mina", email: "mina@example.invalid" }, isDeleted: false, createdAt: new Date(Date.now() - 72 * 36e5), updatedAt: new Date() });
    await SupportTicket.collection.insertOne({ origin: OTHER, ticketNo: "X-1", subject: "Other brand", status: "new", issueRaisedBy: { email: "x@example.invalid" }, isDeleted: false, createdAt: new Date() });
    ids.SupportComment = SupportComment; ids.Survey = Survey; ids.Response = Response;
    token = generate({ _id: String(admin.insertedId), origin: ORIGIN, role: "admin" });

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

const call = (path, { method = "GET", body, actor = MADP_A } = {}) =>
    fetch(`${url}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "x-madp-origin": ORIGIN, "x-madp-actor": actor, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

test("segments: this brand's segments with member counts, and settings that sign-up then follows", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const s = await call("/segments");
    assert.equal(s.status, 200);
    const patient = s.body.data.find((x) => x.name === "patient");
    assert.deepEqual(patient.members, { active: 5, suspended: 1 }); // not the admin account
    assert.equal(s.body.data.find((x) => x.name === "minor patient").settings.minAge, 13);
    const ch = await call("/segments/patient", { method: "PUT", body: { signupOpen: false } });
    assert.equal(ch.status, 200);
    assert.deepEqual(ch.body.data.after, { signupOpen: false });
    const { signupRefusal } = await import("../app/admin/audiences.js");
    assert.match(await signupRefusal(ORIGIN, "patient", {}), /closed/);
    assert.equal(await signupRefusal(ORIGIN, "care giver", {}), null);
    await call("/segments/patient", { method: "PUT", body: { countries: ["in"], signupOpen: true } });
    assert.match(await signupRefusal(ORIGIN, "patient", { country: "US" }), /country/);
    assert.equal(await signupRefusal(ORIGIN, "patient", { country: "IN" }), null);
    await call("/segments/patient", { method: "PUT", body: { countries: [] } });
});

test("audiences: count, save and recount on this brand only; closed registrations never match", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const c = await call("/audiences/count", { method: "POST", body: { filter: { categories: ["patient"], countries: ["in"] } } });
    assert.equal(c.status, 200);
    assert.equal(c.body.data.count, 1);
    const all = await call("/audiences/count", { method: "POST", body: { filter: {} } });
    assert.equal(all.body.data.count, 7); // 6 adult members + the teen; not the admin, the suspended one or the other brand
    const byAnswer = await call("/audiences/count", { method: "POST", body: { filter: { answers: [{ question: "pets", values: ["dog"] }] } } });
    assert.equal(byAnswer.body.data.count, 1);
    const active = await call("/audiences/count", { method: "POST", body: { filter: { activeWithinDays: 30 } } });
    assert.equal(active.status, 400);
    assert.equal(active.body.code, "not_supported");
    const saved = await call("/audiences", { method: "POST", body: { name: "India patients", filter: { categories: ["patient"], countries: ["in"] } } });
    assert.equal(saved.status, 200);
    assert.equal((await call("/audiences")).body.data[0].lastCount, 1);
    assert.equal((await call(`/audiences/${saved.body.data.id}/count`, { method: "POST" })).body.data.count, 1);
});

test("surveys: create, go live, invite (dry run first, no e-mail) and reconcile", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const made = await call("/surveys", { method: "POST", body: { name: "Food habits", slug: "food-habits", category: "patient", source: "inhouse", points: 120, loi: 10, minQualityScore: 50 } });
    assert.equal(made.status, 200);
    const id = made.body.data.id;
    assert.equal((await call(`/surveys/${id}/status`, { method: "POST", body: { status: "active" } })).status, 400); // no link yet
    await call(`/surveys/${id}`, { method: "PUT", body: { link: "https://survey.example.invalid/s/1" } });
    assert.equal((await call(`/surveys/${id}/status`, { method: "POST", body: { status: "active" } })).status, 200);
    const f = await call(`/surveys/${id}/feasibility`, { method: "POST", body: {} });
    assert.equal(f.body.data.eligible, 4); // the four patients with no score; Mina (40), the suspended one and the admin are out
    const dry = await call(`/surveys/${id}/invite`, { method: "POST", body: {} });
    assert.deepEqual([dry.body.data.dryRun, dry.body.data.wouldInvite, dry.body.data.emailSent], [true, 4, false]);
    assert.equal(await ids.Response.collection.countDocuments({ origin: ORIGIN }), 0);
    const real = await call(`/surveys/${id}/invite?dryRun=0`, { method: "POST", body: {} });
    assert.equal(real.body.data.invited, 4);
    const rows = (await call(`/surveys/${id}/responses`)).body.data.rows;
    const r = await call(`/surveys/${id}/reconcile`, { method: "POST", body: { approve: [rows[0].id], reason: "client final list" } });
    assert.equal(r.body.data.approved, 1);
    assert.equal((await call("/surveys")).body.data[0].counts.complete, 1);
    const premium = await call("/surveys", { method: "POST", body: { name: "Pro", slug: "pro", category: "healthcare professional", source: "x", points: 1, loi: 5, premium: { enabled: true } } });
    assert.equal(premium.body.code, "not_supported");
});

test("points: an applied adjustment is a credited reward the member sees; a big one waits for a second admin", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const a = await call(`/members/${ids.mina}/points`, { method: "POST", body: { points: 25, reasonCode: "goodwill", note: "sorry for the delay" } });
    assert.equal(a.status, 200);
    assert.deepEqual([a.body.data.before.available, a.body.data.after.available], [50, 75]);
    const credited = await models.Reward.collection.findOne({ origin: ORIGIN, "reference.source": "Adjustment" });
    assert.equal(credited.reward, 25);
    assert.equal(credited.status, "Approved");
    // the member area reads the same ledger
    const { readPoints } = await import("../app/lib/points.js");
    assert.equal((await readPoints({ _id: new mongoose.Types.ObjectId(ids.mina), origin: ORIGIN })).approvedPoints, 75);
    const over = await call(`/members/${ids.mina}/points`, { method: "POST", body: { points: -500, reasonCode: "fraud_reversal", note: "too much taken" } });
    assert.equal(over.status, 409);
    const big = await call(`/members/${ids.mina}/points`, { method: "POST", body: { points: 1000, reasonCode: "support_fix", note: "missing credit", needsApproval: true } });
    assert.equal(big.body.data.adjustment.status, "pending");
    const queue = await call("/points/approvals");
    assert.equal(queue.body.data.length, 1);
    const self = await call(`/points/approvals/${big.body.data.adjustment.id}`, { method: "POST", body: { decision: "approve" } });
    assert.equal(self.body.code, "four_eyes");
    const ok = await call(`/points/approvals/${big.body.data.adjustment.id}`, { method: "POST", body: { decision: "approve" }, actor: MADP_B });
    assert.equal(ok.status, 200);
    assert.equal((await call(`/members/${ids.mina}/ledger`)).body.data.balances.available, 1075);
    assert.deepEqual((await call("/points/holds")).body.data, []);
    assert.equal((await call("/points/holds", { method: "POST", body: {} })).body.code, "invalid_value");
});

test("points holds: held points leave the balance, the member sees only the note, release gives them back", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const { Reward, Response } = models;
    const { readPoints } = await import("../app/lib/points.js");
    const mina = new mongoose.Types.ObjectId(ids.mina);
    const member = { _id: mina, origin: ORIGIN };
    const profile = await Reward.collection.findOne({ origin: ORIGIN, user: mina, "reference.source": "Profile" });
    // a completed survey and the (still Pending) Reward row that credits it, as lib/points.js syncs it
    const resp = await Response.collection.insertOne({ origin: ORIGIN, user: mina, status: "complete", points: 30, survey: { slug: "held-survey", name: "Held survey" }, isDeleted: false, createdAt: new Date() });
    await Reward.collection.insertOne({ origin: ORIGIN, user: mina, activity: "Survey: Held survey", reward: 30, reference: { id: resp.insertedId, source: "Response" }, status: "Approved", balance: 1105, isDeleted: false, createdAt: new Date() });
    assert.equal((await call(`/members/${ids.mina}/ledger`)).body.data.balances.available, 1105);
    const p0 = await readPoints(member);

    // checks: a reason, and an entry of this member
    assert.equal((await call("/points/holds", { method: "POST", body: { member: ids.mina, source: "reward", entry: String(profile._id), reason: "x" } })).body.code, "reason_required");
    assert.equal((await call("/points/holds", { method: "POST", body: { member: ids.ravi, source: "reward", entry: String(profile._id), reason: "speeder check" } })).status, 404);

    const r = await call("/points/holds", { method: "POST", body: { member: ids.mina, source: "reward", entry: String(profile._id), reason: "suspected speeder", memberNote: "Being checked", expectedBy: "2027-01-15" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.existing, false);
    const again = await call("/points/holds", { method: "POST", body: { member: ids.mina, source: "reward", entry: String(profile._id), reason: "suspected speeder" } });
    assert.deepEqual(again.body.data, { id: r.body.data.id, existing: true });
    // a survey hold names the response; it holds the Reward row that credits it
    const s = await call("/points/holds", { method: "POST", body: { member: ids.mina, source: "survey", entry: String(resp.insertedId), reason: "straightlining" } });
    assert.equal(s.status, 200);

    const list = (await call(`/points/holds?member=${ids.mina}`)).body.data;
    assert.equal(list.length, 2);
    const rh = list.find((h) => h.source === "reward");
    assert.deepEqual([rh.member, rh.entry, rh.reason, rh.memberNote], [ids.mina, String(profile._id), "suspected speeder", "Being checked"]);
    assert.equal(list.find((h) => h.source === "survey").memberNote, "Being checked by our quality team");
    assert.deepEqual((await call(`/points/holds?member=${ids.ravi}`)).body.data, []);

    // MADP's ledger: both rows on hold, out of the available balance
    const led = (await call(`/members/${ids.mina}/ledger`)).body.data;
    assert.deepEqual([led.balances.available, led.balances.onHold], [1025, 80]);
    const held = led.entries.filter((e) => e.status === "on_hold");
    assert.equal(held.length, 2);
    assert.equal(held.find((e) => e.id === String(profile._id)).note, "Being checked");
    assert.equal((await call(`/members/${ids.mina}`)).body.data.points.available, 1025);
    // held points can't be taken away by a deduction
    assert.equal((await call(`/members/${ids.mina}/points`, { method: "POST", body: { points: -1100, reasonCode: "fraud_reversal", note: "takes held points" } })).status, 409);

    // the member (GET /me/points reads this): held points and notes, never the reason
    const p1 = await readPoints(member);
    assert.equal(p1.heldPoints, 80);
    assert.equal(p1.totalPoints, p0.totalPoints - 80);
    assert.equal(p1.approvedPoints, p0.approvedPoints - 80);
    assert.deepEqual(p1.holds.map((h) => h.note).sort(), ["Being checked", "Being checked by our quality team"]);
    assert.equal(p1.history.find((h) => String(h._id) === String(profile._id)).onHold, true);
    assert.ok(!JSON.stringify(p1).includes("speeder") && !JSON.stringify(p1).includes("straightlining"));

    // release: back in the balance; a second release finds no open hold
    const rel = await call(`/points/holds/${r.body.data.id}/release`, { method: "POST" });
    assert.deepEqual(rel.body.data, { before: { status: "on_hold" }, after: { status: "released" }, member: ids.mina });
    assert.equal((await call(`/points/holds/${r.body.data.id}/release`, { method: "POST" })).status, 404);
    await call(`/points/holds/${s.body.data.id}/release`, { method: "POST" });
    assert.equal((await call(`/members/${ids.mina}/ledger`)).body.data.balances.available, 1105);
    assert.deepEqual((await call("/points/holds")).body.data, []);
    const p2 = await readPoints(member);
    assert.deepEqual([p2.heldPoints, p2.totalPoints], [0, p0.totalPoints]);
});

test("quality: review list, a logged score change, and referrers whose referrals never take part", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const r = await call("/quality/review?below=60");
    assert.deepEqual(r.body.data.rows.map((x) => x.name), ["Mina M."]);
    const ch = await call(`/members/${ids.mina}/quality`, { method: "POST", body: { rule: "manual_review", delta: 30, note: "checked by hand" } });
    assert.deepEqual([ch.body.data.before.score, ch.body.data.after.score, ch.body.data.tier], [40, 70, "bronze"]);
    assert.equal((await call(`/members/${ids.mina}/quality`)).body.data[0].rule, "manual_review");
    const fraud = await call("/referrals/fraud?minReferrals=5");
    assert.equal(fraud.body.data.referrers[0].referrals, 5);
    // one referral finished the survey reconciled above; the other four never took part
    assert.equal(fraud.body.data.referrers[0].finishedASurvey, 1);
    assert.equal(fraud.body.data.referrers[0].inactiveShare, 80);
    assert.deepEqual(fraud.body.data.sharedPayouts, []);
});

test("ticket desk: this brand's tickets, a reply the member sees and a note they never see", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const l = await call("/tickets");
    assert.equal(l.body.data.total, 1);
    const row = l.body.data.items[0];
    assert.equal(row.from.email, "m***@example.invalid");
    assert.ok(row.tags.includes("account_deletion"));
    assert.equal(row.overdue, true);
    assert.equal(l.body.data.summary.accountDeletion, 1);
    const reply = await call(`/tickets/${row.id}/reply`, { method: "POST", body: { message: "We are on it", agentName: "Asha" } });
    assert.deepEqual([reply.body.data.emailSent, reply.body.data.status], [false, "pending"]);
    await call(`/tickets/${row.id}/reply`, { method: "POST", body: { message: "internal only", internal: true } });
    const one = await call(`/tickets/${row.id}`);
    assert.deepEqual(one.body.data.conversation.map((c) => c.type), ["reply", "note"]);
    // the member's Support page reads the conversation without the note
    const { default: support } = await import("../app/controller/Support.js");
    support.request = { origin: ORIGIN };
    const seen = await support.conversation({ ticketNo: "MHO-0001" });
    assert.deepEqual(seen.map((c) => c.type), ["reply"]);
    assert.equal((await call(`/tickets/${row.id}/status`, { method: "POST", body: { status: "resolved" } })).body.data.after.status, "resolved");
    assert.equal((await call(`/tickets/${row.id}`, { method: "PUT", body: { priority: "high" } })).body.data.after.priority, "high");
});

test("teen panel: teens with their parent link, the registration pipeline, and revoking the links", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const l = await call("/teens");
    assert.equal(l.body.data.total, 1);
    const teen = l.body.data.items[0];
    assert.equal(teen.name, "Tara T.");
    assert.equal(teen.age, 15);
    assert.equal(teen.guardian.email, "p***@example.invalid");
    assert.equal(teen.registration.status, "active");
    const one = await call(`/teens/${ids.teen}`);
    assert.deepEqual(one.body.data.consents.map((c) => [c.party, c.accepted]), [["guardian", ["parent-consent"]]]);
    const p = await call("/teens/registrations?status=active");
    assert.equal(p.body.data.counts.active, 1);
    assert.equal(p.body.data.items[0].reference, `MHO-TN-${ids.teen.slice(-6).toUpperCase()}`);
    assert.equal((await call(`/teens/${ids.teen}/revoke-links`, { method: "POST", body: {} })).status, 400);
    const rv = await call(`/teens/${ids.teen}/revoke-links`, { method: "POST", body: { reason: "parent asked us" } });
    assert.equal(rv.body.data.revoked, 1);
    assert.equal((await call(`/teens/${ids.teen}`)).body.data.registration.status, "cancelled");
    assert.equal((await call(`/teens/registrations/${ids.teen}/approve`, { method: "POST", body: { reason: "ok" } })).status, 501);
    assert.equal((await call(`/teens/${ids.teen}/graduate`, { method: "POST", body: {} })).status, 501);
    assert.equal((await call(`/teens/${ids.mina}`)).status, 404);
});
