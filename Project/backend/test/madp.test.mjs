// MHO <-> MADP: the admin "Integrated Applications" page (/admin/apps, API /api/v1/user/apps) and the MADP Panel API
// Contract routes an app token reads (discovery, changes feeds, a member's answers).
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/madp.test.mjs
// All data here is DEMO data (demo- names, @example.invalid e-mails).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = process.env.API_DIR || path.resolve(here, "..");
const from = (p) => import(pathToFileURL(path.join(API_DIR, p)).href);

const MONGO = process.env.MONGO_URL && `${process.env.MONGO_URL}/mho_madp`;
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

if (!MONGO) {
    test("MADP connection (needs MONGO_URL)", { skip: true }, () => {});
} else {
    const { default: mongoose } = await import("mongoose");
    const { default: express } = await import("express");
    const { default: appRoute } = await from("app/routes/index.js");
    const { setOrigin, Token } = await from("utils/index.js");
    await mongoose.connect(`${MONGO}_${Date.now()}`);
    const db = mongoose.connection.db;
    const app = express();
    app.use([express.json(), setOrigin, appRoute]);
    const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });

    const MHO = "www.myhealthopinions.com", OTHER = "www.myfrequentrewards.com";
    const call = (method, url, { host = MHO, token, body } = {}) => new Promise((resolve, reject) => {
        const data = body === undefined ? null : JSON.stringify(body);
        const req = http.request({
            host: "127.0.0.1", port: server.address().port, path: url, method,
            headers: { host, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }
        }, (res) => {
            let t = ""; res.on("data", (c) => { t += c; });
            res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(t || "{}") }));
        });
        req.on("error", reject);
        if (data) req.write(data);
        req.end();
    });
    const oid = () => new mongoose.Types.ObjectId();
    const now = Date.now();
    const ago = (s) => new Date(now - s * 1000);
    const person = (over) => ({
        _id: oid(), origin: MHO, name: { first: "Demo", last: "Member" }, gender: "Other", dob: new Date("1990-01-01"),
        category: "patient", role: "respondent", isActive: true, isDeleted: false, isVerified: { email: "verified" },
        createdAt: ago(600), updatedAt: ago(600), ...over
    });
    const admin = person({ mail: "demo-admin@example.invalid", role: "admin", category: "admin" });
    const member = person({ mail: "demo-patient@example.invalid", marketingOptIn: true, updatedAt: ago(300) });
    const teen = person({ mail: "demo-teen@example.invalid", category: "minor patient", updatedAt: ago(200) });
    const fresh = person({ mail: "demo-fresh@example.invalid", updatedAt: new Date() }); // inside the 5 s hold-back
    const otherBrand = person({ mail: "demo-other@example.invalid", origin: OTHER, role: "admin", updatedAt: ago(100) });
    const tokenOf = (u) => Token.generate({ _id: String(u._id), origin: u.origin, role: u.role }, "1h");
    const adminToken = tokenOf(admin), memberToken = tokenOf(member);
    let appToken;

    test.before(async () => {
        await db.collection("User").insertMany([admin, member, teen, fresh, otherBrand]);
        await db.collection("GuardianLink").insertOne({ minor: teen._id, parentEmail: "demo-parent@example.invalid", status: "approved", decidedAt: ago(250), requestedAt: ago(400), origin: MHO });
        await db.collection("Answer").insertMany([
            { user: String(member._id), question: "diagnosed-conditions", answer: ["diabetes"], origin: MHO, isActive: true, isDeleted: false, updatedAt: ago(120), createdAt: ago(120) },
            { user: String(member._id), question: "firstname", answer: ["Demo"], origin: MHO, isActive: true, isDeleted: false, updatedAt: ago(110), createdAt: ago(110) }
        ]);
        await db.collection("Reward").insertMany([
            { user: member._id, activity: "Friend joined: Demo", reward: 100, reference: { id: oid(), source: "Referral" }, status: "Approved", balance: 100, origin: MHO, updatedAt: ago(90), createdAt: ago(90) },
            { user: member._id, activity: "Redeem (50 points)", reward: -50, reference: { id: oid(), source: "Payout" }, status: "Pending", balance: 50, origin: MHO, updatedAt: ago(80), createdAt: ago(80) }
        ]);
    });

    test("the apps page lists, adds and renames apps (it used to fall into GET /user/:id)", async () => {
        let r = await call("GET", "/api/v1/user/apps", { token: adminToken });
        assert.equal(r.status, 200);
        assert.deepEqual(r.json, { status: "success", message: "", data: [] });
        r = await call("PUT", "/api/v1/user/apps", { token: adminToken, body: { name: { first: "MADP" } } });
        assert.equal(r.status, 200);
        assert.equal(r.json.data[0].fullName, "MADP");
        const id = r.json.data[0]._id;
        r = await call("PATCH", "/api/v1/user/apps", { token: adminToken, body: { _id: id, name: { first: "MADP live" } } });
        assert.equal(r.json.data[0].name.first, "MADP live");
        r = await call("GET", "/api/v1/user/apps", { token: adminToken });
        assert.equal(r.json.data.length, 1);
        assert.ok(!(await db.collection("User").findOne({ mail: /madp/i })), "an app is not a member record");
    });

    test("only admins manage apps; a member or another brand gets nothing", async () => {
        assert.equal((await call("GET", "/api/v1/user/apps", { token: memberToken })).status, 403);
        assert.equal((await call("GET", "/api/v1/user/apps")).status, 401);
        assert.equal((await call("GET", "/api/v1/user/apps", { host: OTHER, token: tokenOf(otherBrand) })).json.data.length, 0);
    });

    test("generate token: the token works, and a new one stops the old one", async () => {
        const [{ _id }] = (await call("GET", "/api/v1/user/apps", { token: adminToken })).json.data;
        const first = await call("POST", "/api/v1/user/apps", { token: adminToken, body: { _id } });
        assert.equal(first.status, 200);
        const t1 = first.json.data[0].token;
        assert.ok(t1);
        assert.equal((await call("GET", "/api/v1/contract", { token: t1 })).status, 200);
        const t2 = (await call("POST", "/api/v1/user/apps", { token: adminToken, body: { _id } })).json.data[0].token;
        const old = await call("GET", "/api/v1/contract", { token: t1 });
        assert.equal(old.status, 401);
        assert.equal(old.json.code, "app_token_revoked");
        appToken = t2;
        // an app token reads data but can't make tokens itself
        assert.equal((await call("POST", "/api/v1/user/apps", { token: appToken, body: { _id } })).status, 403);
        // and it belongs to its own brand only
        assert.equal((await call("GET", "/api/v1/contract", { host: OTHER, token: appToken })).status, 403);
    });

    test("discovery declares the contract, MHO's brand and special-category data", async () => {
        const r = await call("GET", "/api/v1/contract", { token: appToken });
        assert.equal(r.json.status, "success");
        const d = r.json.data;
        assert.equal(d.contract, "madp-panel-api");
        assert.match(d.version, /^1\.\d+\.\d+$/);
        assert.deepEqual(d.brands.map((b) => b.origin), [MHO]);
        for (const c of ["contract.discovery", "questions.read", "options.read", "questionnaires.read", "changes.members", "changes.answers", "changes.deletions", "special_category"])
            assert.ok(d.capabilities.includes(c), c);
        // the console's members, question bank and profiles (app/admin), and no other admin feature
        assert.deepEqual(d.capabilities.filter((c) => c.startsWith("admin.")), ["admin.members", "admin.question_bank", "admin.profiles", "admin.segments", "admin.audiences", "admin.surveys", "admin.points", "admin.quality", "admin.tickets", "admin.teens", "admin.data_requests", "admin.help", "admin.content", "admin.messages", "admin.experts", "admin.switches", "admin.reminders", "admin.token", "admin.support.status", "admin.support.actions", "admin.quality_settings", "admin.support.link", "admin.members.contact", "admin.members.delete", "admin.members.duplicates", "admin.trash", "admin.profiles.create", "admin.question_bank.option", "admin.social_follows", "admin.ratings", "admin.teens.guardian_address", "admin.partner_surveys", "admin.profile_prompt"]);
        assert.equal((await call("GET", "/api/v1/contract", { token: memberToken })).status, 403, "a member token fails loudly");
    });

    test("members feed: own brand only, staff flagged, teen consent from the guardian link, newest 5 s held back", async () => {
        const r = await call("GET", "/api/v1/changes/members?limit=500", { token: appToken });
        assert.equal(r.status, 200);
        const items = r.json.data.items;
        const mails = items.map((m) => m.mail);
        assert.ok(mails.includes(member.mail) && mails.includes(teen.mail));
        assert.ok(!mails.includes(fresh.mail), "a record changed in the last 5 s waits for the next call");
        assert.ok(!mails.includes(otherBrand.mail));
        assert.equal(items.find((m) => m.mail === admin.mail).isStaff, true);
        assert.equal(items.find((m) => m.mail === teen.mail).parent.consent, true);
        assert.deepEqual(items.find((m) => m.mail === member.mail).marketingOptIn, { granted: true, at: null, source: "sign-up" });
        assert.ok(!JSON.stringify(items).includes("demo-parent@"), "the parent's details never leave");
        assert.ok(!JSON.stringify(items).includes("password"));
        assert.equal(r.json.data.more, false);
        const again = await call("GET", `/api/v1/changes/members?cursor=${encodeURIComponent(r.json.data.cursor)}`, { token: appToken });
        assert.equal(again.json.data.items.length, 0, "a stored cursor gets each change once");
        assert.equal((await call("GET", "/api/v1/changes/members", { token: memberToken })).status, 403);
        assert.equal((await call("GET", "/api/v1/changes/members?cursor=nonsense", { token: appToken })).status, 400);
    });

    test("paging: limit 1 walks the feed with a moving cursor", async () => {
        const seen = [];
        let cursor = "";
        for (let i = 0; i < 10; i++) {
            const r = await call("GET", `/api/v1/changes/members?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { token: appToken });
            seen.push(...r.json.data.items.map((m) => m._id));
            cursor = r.json.data.cursor;
            if (!r.json.data.more) break;
        }
        assert.equal(new Set(seen).size, seen.length);
        assert.equal(seen.length, 3);
    });

    test("answers feed leaves identifier questions out; member answers route keys answers by question", async () => {
        const r = await call("GET", "/api/v1/changes/answers", { token: appToken });
        assert.deepEqual(r.json.data.items.map((a) => [a.question, a.answer]), [["diagnosed-conditions", ["diabetes"]]]);
        const p = await call("GET", `/api/v1/user/${member._id}/profile`, { token: appToken });
        assert.equal(p.status, 200);
        assert.ok("diagnosed-conditions" in p.json.data);
        assert.ok(!("mail" in p.json.data), "answers only, no account details");
        assert.equal((await call("GET", `/api/v1/user/${otherBrand._id}/profile`, { token: appToken })).status, 404);
        assert.equal((await call("GET", `/api/v1/user/${member._id}/profile`, { token: tokenOf(teen) })).status, 403);
    });

    test("rewards feed: points signed, payouts marked, the referred friend's name is not sent", async () => {
        const r = await call("GET", "/api/v1/changes/rewards", { token: appToken });
        const items = r.json.data.items;
        assert.deepEqual(items.map((x) => [x.category, x.points, x.status]), [["referral", 100, "approved"], ["payout", -50, "pending"]]);
        assert.equal(items[0].title, null);
    });

    test("deleting a member or refreshing their answers reaches the deletions feed", async () => {
        const gone = person({ mail: "demo-gone@example.invalid" });
        await db.collection("User").insertOne(gone);
        assert.equal((await call("POST", "/api/v1/user/refresh", { token: adminToken, body: { user: String(member._id) } })).status, 200);
        assert.equal((await call("DELETE", `/api/v1/user/${gone._id}`, { token: adminToken })).status, 200);
        await db.collection("Tombstone").updateMany({}, { $set: { updatedAt: ago(30) } }); // past the 5 s hold-back
        const r = await call("GET", "/api/v1/changes/deletions", { token: appToken });
        assert.deepEqual(r.json.data.items.map((t) => [t.kind, t.user]).sort(), [["answers", String(member._id)], ["member", String(gone._id)]]);
    });

    test("the app token runs the console's admin routes; switching the app off stops its token", async () => {
        const a = await call("GET", "/api/v1/admin/members", { token: appToken });
        assert.equal(a.status, 200);
        assert.equal(a.json.status, "success");
        // experts are served since PR #73; an admin feature this panel does not serve gets a clear 404
        assert.equal((await call("GET", "/api/v1/admin/experts", { token: appToken })).status, 200);
        assert.equal((await call("GET", "/api/v1/admin/no-such-feature", { token: appToken })).status, 404);
        // the ticket desk is served (MADP issue #134)
        assert.equal((await call("GET", "/api/v1/admin/tickets", { token: appToken })).status, 200);
        const [{ _id }] = (await call("GET", "/api/v1/user/apps", { token: adminToken })).json.data;
        await call("PATCH", "/api/v1/user/apps", { token: adminToken, body: { _id, isActive: false } });
        assert.equal((await call("GET", "/api/v1/changes/members", { token: appToken })).status, 401);
        assert.equal((await call("POST", "/api/v1/user/apps", { token: adminToken, body: { _id } })).status, 400);
    });

    test.after(async () => { server.close(); await db.dropDatabase(); await mongoose.disconnect(); });
}
